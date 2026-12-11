/-
Differential check entry point. Usage: eldorado-check <maps.json> <cases.jsonl>
Prints one JSON line per case: the legal action keys, the situation after the case's action, and a verdict per
payment. scripts/lean-diff.ts writes the input and compares the output with the engine.
-/
import Eldorado.Io

open Lean (Json)
open Eldorado

/-- Answers one situation line. -/
def answer (maps : Std.HashMap String GameMap) (line : String) : Except String Json := do
  let j ← Json.parse line
  let s ← parseSit maps j
  let keys := sortStr (s.legal.map Action.key).eraseDups
  let post ← match j.getObjVal? "action" with
    | .ok .null => pure Json.null
    | .ok a => do pure (summary (s.apply (← parseAction a)))
    | .error _ => pure Json.null
  let mut verdicts := #[]
  for p in (j.getObjVal? "payments").toOption.bind (·.getArr?.toOption) |>.getD #[] do
    verdicts := verdicts.push (Json.bool (s.payValid (← getStr p "target") (← parsePay (← p.getObjVal? "pay"))))
  return Json.mkObj [("id", ← j.getObjVal? "id"), ("legal", strs keys), ("post", post), ("payments", Json.arr verdicts)]

def main (args : List String) : IO UInt32 := do
  let [mapsPath, casesPath] := args | do
    IO.eprintln "usage: eldorado-check <maps.json> <cases.jsonl>"
    return 2
  let mapsJson ← IO.ofExcept (Json.parse (← IO.FS.readFile mapsPath))
  let mut maps : Std.HashMap String GameMap := {}
  for (id, m) in (← IO.ofExcept mapsJson.getObj?).toArray do
    maps := maps.insert id (← IO.ofExcept (parseMap m))
  let out ← IO.getStdout
  for line in (← IO.FS.lines casesPath) do
    if line.all Char.isWhitespace then continue
    match answer maps line with
    | .ok j => out.putStrLn j.compress
    | .error e => out.putStrLn (Json.mkObj [("error", Json.str e)]).compress
  return 0
