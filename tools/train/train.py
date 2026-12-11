"""Trains the neural bot's judge models on data written by src/sim/export-data.ts, for training only.

The model is the shipped judge's shape: sparse first layer over the bot inputs (src/bot/neural/encode.ts), ReLU
layers 128 and 64 (src/bot/neural/net.ts), a score head and a value head.

Stages:
  pretrain  imitation of the data's reference choice (cross-entropy over its candidates) plus the
            acting player's final reward as a value target, from cheap self-play data
  finetune  the rollout labels' score differences to the reference, as src/sim/train-judge.ts

Weights are written in the JSON formats the TypeScript bot reads. Example:
  tools/train/.venv/bin/python tools/train/train.py --stage finetune --data $TMPDIR/labels \
      --init <pretrain out>/best.pt --out $TMPDIR/ft --progress $TMPDIR/progress.jsonl
"""

import argparse
import base64
import json
import math
import os
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

MARGINS = [0.0, 0.02, 0.05, 0.1, 0.2]
# The first layer of the shipped MLP is sized for about this many non-zero inputs (net.ts ACTIVE_INPUTS).
ACTIVE_INPUTS = 150


class Data:
    """Decisions of one export, with their candidates' sparse inputs; `batch` gathers some of them."""

    def __init__(self, prefix, visible=0):
        """Read `<prefix>.json` and the arrays next to it; with `visible`, inputs from that position on read as 0."""
        self.visible = visible
        meta = json.load(open(file=prefix + ".json"))
        self.meta = meta
        self.features = meta["features"]

        def read(name, dtype):
            return np.fromfile(file=f"{prefix}.{name}.bin", dtype=dtype)

        self.offsets = read(name="offsets", dtype=np.int32).astype(np.int64)
        self.index = np.memmap(filename=f"{prefix}.index.bin", dtype=np.uint16, mode="r")
        self.value = np.memmap(filename=f"{prefix}.value.bin", dtype=np.float32, mode="r")
        self.starts = read(name="starts", dtype=np.int32).astype(np.int64)
        self.q = read(name="q", dtype=np.float32) if meta["hasQ"] else None
        self.results = read(name="results", dtype=np.float32)
        self.kind = read(name="kind", dtype=np.uint8)
        self.expansion = read(name="expansion", dtype=np.uint8)
        self.held_out = read(name="heldOut", dtype=np.uint8)
        self.decisions = meta["decisions"]

    def batch(self, decisions):
        """Everything the models and losses need for the decisions with these numbers."""
        counts = self.starts[decisions + 1] - self.starts[decisions]
        first = np.concatenate([[0], np.cumsum(counts)[:-1]])
        cands = np.repeat(self.starts[decisions] - first, counts) + np.arange(counts.sum())
        lengths = self.offsets[cands + 1] - self.offsets[cands]
        bag = np.concatenate([[0], np.cumsum(lengths)[:-1]])
        entries = np.repeat(self.offsets[cands] - bag, lengths) + np.arange(lengths.sum())
        index = self.index[entries].astype(np.int64)
        value = np.asarray(self.value[entries], dtype=np.float32)
        if self.visible:
            hidden = index >= self.visible
            index[hidden] = 0
            value = np.where(hidden, np.float32(0), value)
        out = dict(
            size=len(decisions),
            count=len(cands),
            cand_dec=torch.from_numpy(np.repeat(np.arange(len(decisions)), counts)),
            first=torch.from_numpy(first),
            counts=torch.from_numpy(counts),
            index=torch.from_numpy(index),
            value=torch.from_numpy(value),
            bag=torch.from_numpy(bag),
            lengths=torch.from_numpy(lengths),
            results=torch.from_numpy(self.results[decisions].copy()),
            expansion=torch.from_numpy(self.expansion[decisions].astype(np.int64)),
            kind=torch.from_numpy(self.kind[decisions].astype(np.int64)),
        )
        if self.q is not None:
            out["q"] = torch.from_numpy(self.q[cands].copy())
        return out


def bag_sum(batch, weight):
    """Each candidate's sparse inputs times `weight` (features x size), summed: an embedding bag."""
    return F.embedding_bag(
        input=batch["index"],
        weight=weight,
        offsets=batch["bag"],
        mode="sum",
        per_sample_weights=batch["value"],
        include_last_offset=False,
    )


class MLP(nn.Module):
    """The shipped judge's shape: sparse first layer, ReLU layers, a score head and a value head."""

    def __init__(self, features, hidden=(128, 64)):
        """Layers with He-uniform starting weights, as net.ts createNet."""
        super().__init__()
        self.features = features
        self.hidden = hidden
        self.first = nn.Parameter(uniform(shape=(features, hidden[0]), fan_in=min(features, ACTIVE_INPUTS)))
        self.first_b = nn.Parameter(torch.zeros(hidden[0]))
        self.mid = nn.Linear(in_features=hidden[0], out_features=hidden[1])
        self.out = nn.Linear(in_features=hidden[1], out_features=1)
        self.vout = nn.Linear(in_features=hidden[1], out_features=1)
        for layer, fan_in in ((self.mid, hidden[0]), (self.out, hidden[1]), (self.vout, hidden[1])):
            layer.weight.data = uniform(shape=tuple(layer.weight.shape), fan_in=fan_in)
            layer.bias.data.zero_()

    def trunk(self, batch):
        """The last hidden layer of every candidate."""
        h = F.relu(bag_sum(batch=batch, weight=self.first) + self.first_b)
        return F.relu(self.mid(h))

    def forward(self, batch, ref):
        """Scores of every candidate and values of the candidates at `ref` (one per decision)."""
        h = self.trunk(batch=batch)
        return self.out(h).squeeze(-1), self.vout(h[ref]).squeeze(-1)

    def head_params(self):
        """The score head, shrunk at the start of fine-tuning."""
        return [self.out.weight, self.out.bias]


def evaluate_finetune(model, data, decisions):
    """Held-out error of the score differences and the reward gained by overruling, as train-judge.ts reports."""
    model.eval()
    sums = dict(all=new_sums(), base=new_sums(), expansion=new_sums())
    with torch.no_grad():
        for chunk in np.array_split(decisions, max(1, len(decisions) // 256)):
            batch = data.batch(decisions=chunk)
            score, _ = model(batch=batch, ref=batch["first"])
            for d in range(batch["size"]):
                lo = int(batch["first"][d])
                hi = lo + int(batch["counts"][d])
                s = score[lo:hi]
                q = batch["q"][lo:hi]
                group = "expansion" if int(batch["expansion"][d]) else "base"
                for name in ("all", group):
                    add_decision(sums=sums[name], s=s, q=q)
    model.train()
    return {name: finish(sums=value) for name, value in sums.items()}


def evaluate_pretrain(model, data, decisions):
    """Held-out imitation cross-entropy, agreement with the reference (all and at "end turn") and value error."""
    model.eval()
    total = dict(ce=0.0, agree=0.0, value=0.0, n=0, end=0.0, ends=0)
    with torch.no_grad():
        for chunk in np.array_split(decisions, max(1, len(decisions) // 512)):
            batch = data.batch(decisions=chunk)
            ce, hits, verr = pretrain_terms(model=model, batch=batch)
            ends = batch["kind"] == 0
            total["ce"] += float(ce) * batch["size"]
            total["agree"] += float(hits.sum())
            total["end"] += float(hits[ends].sum())
            total["ends"] += int(ends.sum())
            total["value"] += float(verr) * batch["size"]
            total["n"] += batch["size"]
    model.train()
    n = max(1, total["n"])
    return dict(ce=total["ce"] / n, agree=total["agree"] / n, value=total["value"] / n,
                agree_end=total["end"] / max(1, total["ends"]))


def export(model, meta):
    """The judge and its value-network twin in the JSON format of net.ts."""
    version = 2 if model.features > 805 else 1

    def net(out):
        return dict(
            featureVersion=version,
            sizes=[model.features, *model.hidden, 1],
            weights=[b64(model.first), b64(model.mid.weight.t()), b64(out.weight.t())],
            biases=[b64(model.first_b), b64(model.mid.bias), b64(out.bias)],
            meta=meta,
        )

    return net(out=model.out), net(out=model.vout)


def main():
    """Parse the flags, train, log every epoch and write the best epoch's weights."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--stage", choices=["pretrain", "finetune"], required=True)
    parser.add_argument("--data", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--init", default=None, help="a .pt state from pretraining, or a net.ts JSON")
    parser.add_argument("--run", default=None)
    parser.add_argument("--progress", default=None)
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--wd", type=float, default=0.01)
    parser.add_argument("--batch", type=int, default=64)
    parser.add_argument("--head-scale", type=float, default=0.02)
    parser.add_argument("--value-weight", type=float, default=1.0)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--features", type=int, default=0, help="read only the first inputs: 805 is layout 1")
    parser.add_argument("--limit", type=int, default=0, help="use only this many decisions (pretraining)")
    args = parser.parse_args()
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    data = Data(prefix=args.data, visible=args.features)
    model = MLP(features=data.features)
    if args.init:
        load_init(model=model, path=args.init)
        if args.stage == "finetune":
            with torch.no_grad():
                for p in model.head_params():
                    p.mul_(args.head_scale)
    params = sum(p.numel() for name, p in model.named_parameters() if not exported_out(name))
    held = np.nonzero(data.held_out)[0]
    train = np.nonzero(data.held_out == 0)[0]
    if args.limit:
        train = train[: args.limit]
        held = held[: max(1, args.limit // 7)]
    run = args.run or os.path.basename(args.out)
    os.makedirs(args.out, exist_ok=True)
    decay = [p for p in model.parameters() if p.ndim >= 2]
    other = [p for p in model.parameters() if p.ndim < 2]
    optimizer = torch.optim.AdamW(
        params=[dict(params=decay, weight_decay=args.wd), dict(params=other, weight_decay=0.0)], lr=args.lr
    )
    steps = args.epochs * math.ceil(len(train) / args.batch)
    warmup = max(1, steps // 20)

    def rate(step):
        if step < warmup:
            return (step + 1) / warmup
        return 0.1 + 0.9 * 0.5 * (1 + math.cos(math.pi * (step - warmup) / max(1, steps - warmup)))

    schedule = torch.optim.lr_scheduler.LambdaLR(optimizer=optimizer, lr_lambda=rate)
    print(f"{run}: mlp {params} parameters, {len(train)} training and {len(held)} held-out decisions")
    started = time.time()
    best = None
    log_epoch(args=args, run=run, params=params, epoch=0, model=model, data=data, held=held, train=train,
              loss=None, seconds=0.0)
    if args.epochs == 0:
        return
    for epoch in range(1, args.epochs + 1):
        order = rng.permutation(train)
        total = 0.0
        for start in range(0, len(order), args.batch):
            batch = data.batch(decisions=np.sort(order[start : start + args.batch]))
            loss = train_loss(model=model, batch=batch, stage=args.stage, value_weight=args.value_weight)
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(parameters=model.parameters(), max_norm=1.0)
            optimizer.step()
            schedule.step()
            total += float(loss.detach()) * batch["size"]
        seconds = time.time() - started
        row = log_epoch(args=args, run=run, params=params, epoch=epoch, model=model, data=data, held=held,
                        train=train, loss=total / len(train), seconds=seconds)
        key = row["heldOutError"]
        if best is None or key < best[0]:
            best = (key, epoch)
            torch.save(obj=model.state_dict(), f=os.path.join(args.out, "best.pt"))
    model.load_state_dict(torch.load(f=os.path.join(args.out, "best.pt")))
    meta = dict(arch="mlp", stage=args.stage, epoch=best[1], run=run, data=data.meta["labels"] or "")
    judge, value = export(model=model, meta=meta)
    json.dump(obj=judge, fp=open(file=os.path.join(args.out, "judge.json"), mode="w"))
    json.dump(obj=value, fp=open(file=os.path.join(args.out, "value.json"), mode="w"))
    write_check(model=model, data=data, decisions=held[:20], path=os.path.join(args.out, "check.json"))
    print(f"best epoch {best[1]} held-out {best[0]:.5f}, {time.time() - started:.0f}s")


def add_decision(sums, s, q):
    """Add one decision's error terms and overruling gains to `sums`."""
    pred = s[1:] - s[0]
    true = q[1:] - q[0]
    sums["error"] += float(((pred - true) ** 2).sum())
    sums["pairs"] += len(pred)
    sums["decisions"] += 1
    best = int(torch.argmax(s))
    for m, margin in enumerate(MARGINS):
        if best != 0 and float(s[best] - s[0]) > margin:
            sums["gains"][m] += float(q[best] - q[0])
            sums["overrules"][m] += 1
    sums["oracle"] += float(q.max() - q[0])


def b64(tensor):
    """A tensor as base64 text of its 32-bit floats, row by row."""
    array = tensor.detach().float().contiguous().numpy().astype(np.float32)
    return base64.b64encode(array.tobytes()).decode("ascii")


def exported_out(name):
    """Whether a parameter belongs to the value head, which is not part of the judge."""
    return name.startswith("vout")


def finish(sums):
    """Means of the summed terms."""
    n = max(1, sums["decisions"])
    return dict(
        decisions=sums["decisions"],
        error=sums["error"] / max(1, sums["pairs"]),
        gains=[g / n for g in sums["gains"]],
        overrules=[o / n for o in sums["overrules"]],
        best=sums["oracle"] / n,
    )


def load_init(model, path):
    """Start from a pretraining state (.pt) or a net.ts weights file."""
    if path.endswith(".pt"):
        model.load_state_dict(torch.load(f=path))
        return
    raw = json.load(open(file=path))
    file = raw.get("net", raw)
    sizes = file["sizes"]

    def read(text, shape):
        return torch.from_numpy(np.frombuffer(base64.b64decode(text), dtype=np.float32).copy()).reshape(shape)

    with torch.no_grad():
        model.first.zero_()
        model.first[: sizes[0]] = read(text=file["weights"][0], shape=(sizes[0], sizes[1]))
        model.first_b.copy_(read(text=file["biases"][0], shape=(sizes[1],)))
        model.mid.weight.copy_(read(text=file["weights"][1], shape=(sizes[1], sizes[2])).t())
        model.mid.bias.copy_(read(text=file["biases"][1], shape=(sizes[2],)))
        model.out.weight.copy_(read(text=file["weights"][2], shape=(sizes[2], 1)).t())
        model.out.bias.copy_(read(text=file["biases"][2], shape=(1,)))


def log_epoch(args, run, params, epoch, model, data, held, train, loss, seconds):
    """Print and append to --progress one line for the epoch, with the field names of round 4."""
    row = dict(run=run, arch="mlp", params=params, stage=args.stage, epoch=epoch, labels=len(train),
               heldOutLabels=len(held), rate=args.lr, trainLoss=None if loss is None else round(loss, 5),
               trainSeconds=round(seconds, 1))
    if args.stage == "finetune":
        result = evaluate_finetune(model=model, data=data, decisions=held)
        at = MARGINS.index(0.05)
        whole = result["all"]
        row.update(heldOutError=round(whole["error"], 5), gainAtMargin005=round(whole["gains"][at], 5),
                   overruleShareAtMargin005=round(whole["overrules"][at], 5), bestPossible=round(whole["best"], 5))
        for name in ("base", "expansion"):
            part = result[name]
            row[name] = dict(labels=part["decisions"], heldOutError=round(part["error"], 5),
                             gainAtMargin005=round(part["gains"][at], 5))
        gains = " ".join(f"m{m} {g:.4f} ({100 * o:.0f}%)" for m, g, o in zip(MARGINS, whole["gains"], whole["overrules"]))
        print(f"epoch {epoch}: loss {row['trainLoss']} | held-out {whole['error']:.5f} | {gains} | "
              f"base {row['base']['gainAtMargin005']:.4f} expansion {row['expansion']['gainAtMargin005']:.4f} | "
              f"{seconds:.0f}s", flush=True)
    else:
        result = evaluate_pretrain(model=model, data=data, decisions=held)
        row.update(heldOutError=round(result["ce"], 5), agree=round(result["agree"], 4),
                   agreeEnd=round(result["agree_end"], 4),
                   valueError=round(result["value"], 5), gainAtMargin005=None, overruleShareAtMargin005=None,
                   bestPossible=None)
        print(f"epoch {epoch}: loss {row['trainLoss']} | held-out cross-entropy {result['ce']:.4f} agree "
              f"{result['agree']:.3f} (end turn {result['agree_end']:.3f}) value error {result['value']:.4f} | {seconds:.0f}s", flush=True)
    if args.progress:
        with open(file=args.progress, mode="a") as handle:
            handle.write(json.dumps(row) + "\n")
    return row


def new_sums():
    """Empty sums for add_decision."""
    return dict(error=0.0, pairs=0, decisions=0, gains=[0.0] * len(MARGINS), overrules=[0] * len(MARGINS), oracle=0.0)


def padded(score, batch):
    """Scores as a decisions x most-candidates matrix, -inf where a decision has fewer."""
    width = int(batch["counts"].max())
    col = torch.arange(batch["count"]) - batch["first"][batch["cand_dec"]]
    out = torch.full((batch["size"], width), float("-inf"))
    out[batch["cand_dec"], col] = score
    return out


def pretrain_terms(model, batch):
    """Imitation cross-entropy (the reference is each decision's first candidate), agreement and value error."""
    score, value = model(batch=batch, ref=batch["first"])
    logits = padded(score=score, batch=batch)
    target = torch.zeros(batch["size"], dtype=torch.long)
    ce = F.cross_entropy(input=logits, target=target)
    hits = (logits.argmax(-1) == 0).float()
    results = batch["results"]
    known = ~torch.isnan(results)
    verr = F.mse_loss(input=value[known], target=results[known]) if known.any() else torch.tensor(0.0)
    return ce, hits, verr


def train_loss(model, batch, stage, value_weight):
    """The loss of one batch for the stage."""
    if stage == "pretrain":
        ce, _, verr = pretrain_terms(model=model, batch=batch)
        return ce + value_weight * verr
    score, _ = model(batch=batch, ref=batch["first"])
    first = batch["first"][batch["cand_dec"]]
    pred = score - score[first]
    true = batch["q"] - batch["q"][first]
    return ((pred - true) ** 2).sum() / batch["size"]


def uniform(shape, fan_in):
    """He-uniform starting weights."""
    spread = math.sqrt(6 / fan_in)
    return (torch.rand(shape) * 2 - 1) * spread


def write_check(model, data, decisions, path):
    """Some held-out decisions' inputs and scores, for checking the TypeScript port gives the same numbers."""
    model.eval()
    batch = data.batch(decisions=decisions)
    with torch.no_grad():
        score, _ = model(batch=batch, ref=batch["first"])
    groups = []
    for d in range(batch["size"]):
        lo = int(batch["first"][d])
        hi = lo + int(batch["counts"][d])
        inputs = []
        for c in range(lo, hi):
            a = int(batch["bag"][c])
            b = a + int(batch["lengths"][c])
            inputs.append(dict(index=batch["index"][a:b].tolist(), value=batch["value"][a:b].tolist()))
        groups.append(dict(inputs=inputs, scores=score[lo:hi].tolist()))
    json.dump(obj=groups, fp=open(file=path, mode="w"))


if __name__ == "__main__":
    main()
