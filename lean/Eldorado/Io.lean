/-
Reads situations written by scripts/lean-diff.ts and writes the model's answers, both as JSON.
Action keys match `modelKey` in that script.
-/
import Lean.Data.Json
import Eldorado.Rules

namespace Eldorado

open Lean (Json)

/-! ## Reading -/

def getArr (j : Json) (k : String) : Except String (Array Json) := do (← j.getObjVal? k).getArr?

def getStr (j : Json) (k : String) : Except String String := do (← j.getObjVal? k).getStr?

def getNat (j : Json) (k : String) : Except String Nat := do (← j.getObjVal? k).getNat?

def getBool (j : Json) (k : String) : Except String Bool := do (← j.getObjVal? k).getBool?

def strList (j : Json) : Except String (List String) := do
  return (← j.getArr?).toList.filterMap fun x => x.getStr?.toOption

def getStrs (j : Json) (k : String) : Except String (List String) := do strList (← j.getObjVal? k)

/-- A JSON string, or none for null. -/
def optStr (j : Json) : Option String := j.getStr?.toOption

def terrainOf : String → Terrain
  | "jungle" => .jungle
  | "village" => .village
  | "water" => .water
  | "rubble" => .rubble
  | "basecamp" => .basecamp
  | "mountain" => .mountain
  | "start" => .start
  | _ => .other

def symOfName : String → Option Sym
  | "machete" => some .machete
  | "coin" => some .coin
  | "paddle" => some .paddle
  | _ => none

def symName : Sym → String
  | .machete => "machete"
  | .coin => "coin"
  | .paddle => "paddle"

/-- Map file entry: {"hexes": [[cell, terrain, cost, cave, finish]], "adjacent": [[cell, [cells]]], "edges": [["a|b", spot]]}. -/
def parseMap (j : Json) : Except String GameMap := do
  let mut hexes : Std.HashMap String Hex := {}
  for h in ← getArr j "hexes" do
    let a ← h.getArr?
    let cell ← a[0]!.getStr?
    hexes := hexes.insert cell
      { terrain := terrainOf (← a[1]!.getStr?), cost := ← a[2]!.getNat?, cave := ← a[3]!.getBool?,
        finish := ← a[4]!.getBool? }
  let mut adjacent : Std.HashMap String (List String) := {}
  for e in ← getArr j "adjacent" do
    let a ← e.getArr?
    adjacent := adjacent.insert (← a[0]!.getStr?) (← strList a[1]!)
  let mut edgeSpot : Std.HashMap String Nat := {}
  for e in ← getArr j "edges" do
    let a ← e.getArr?
    edgeSpot := edgeSpot.insert (← a[0]!.getStr?) (← a[1]!.getNat?)
  return { hexes := hexes, adjacent := adjacent, edgeSpot := edgeSpot }

def parseBlockade (j : Json) : Option Blockade :=
  match j with
  | .null => none
  | _ => (do
      let owner := match j.getObjVal? "owner" with
        | .ok (.num n) => some n.mantissa.toNat
        | _ => none
      return ({ num := ← getNat j "number", terrain := terrainOf (← getStr j "terrain"), cost := ← getNat j "cost",
                owner := owner } : Blockade)).toOption

def parseActive (j : Json) : Option Active :=
  match j with
  | .null => none
  | _ => (do
      let sym ← getStr j "sym"
      return ({ id := ← getStr j "id", sym := symOfName sym, left := ← getNat j "left", piece := ← getNat j "piece" } :
        Active)).toOption

/-- A situation line; engine arrays have the top of a pile last, the model keeps it first. -/
def parseSit (maps : Std.HashMap String GameMap) (j : Json) : Except String Sit := do
  let mapId ← getStr j "map"
  let some map := maps.get? mapId | throw s!"unknown map {mapId}"
  let pieces := (← getArr j "pieces").toList.map fun p => (p.getArr?.toOption.getD #[]).toList.map optStr
  let mut locks := []
  for l in ← getArr j "locks" do locks := locks ++ [← strList l]
  let mut caves := []
  for c in ← getArr j "caves" do
    let a ← c.getArr?
    caves := caves ++ [(← a[0]!.getStr?, (← strList a[1]!).reverse)]
  let mut piles := []
  for p in ← getArr j "piles" do
    let a ← p.getArr?
    piles := piles ++ [(← a[0]!.getStr?, ← a[1]!.getNat?)]
  let pending := match j.getObjVal? "pending" with
    | .ok (.num n) => some n.mantissa.toNat
    | _ => none
  return {
    map := map, current := ← getNat j "current", pieces := pieces, locks := locks,
    hand := ← getStrs j "hand", drawPile := (← getStrs j "draw").reverse, discard := ← getStrs j "discard",
    played := ← getStrs j "played", tokens := ← getStrs j "tokens", removed := ← getStrs j "removed",
    used := ← getStrs j "used",
    owned := (← getArr j "owned").toList.filterMap fun x => x.getNat?.toOption,
    blockades := (← getArr j "blockades").toList.map parseBlockade,
    caves := caves, board := (← getArr j "board").toList.map optStr, piles := piles,
    active := parseActive (← j.getObjVal? "active"),
    bought := ← getBool j "bought", passOcc := ← getBool j "passOccupied", anySym := ← getBool j "anySymbol",
    lastItem := optStr (← j.getObjVal? "lastItem"), pending := pending }

def parsePay (j : Json) : Except String (List Pay) := do
  let mut out := []
  for e in ← j.getArr? do out := out ++ [({ id := ← getStr e "id", half := ← getBool e "half" } : Pay)]
  return out

/-- An engine action in the save format, for the kinds the model covers. -/
def parseAction (j : Json) : Except String Action := do
  let t ← getStr j "t"
  let cards := (getStrs j "cards").toOption.getD []
  match t with
  | "move" => return .move (← getStr j "id") ((symOfName (← getStr j "sym")).getD .machete) (← getNat j "piece") (← getStr j "to")
  | "step" => return .step (← getStr j "to")
  | "stop" => return .stop
  | "cards" => return .cards (← getNat j "piece") (← getStr j "to") cards
  | "native" => return .native (← getStr j "id") (← getNat j "piece") (← getStr j "to")
  | "blockade" =>
    let spot ← getNat j "spot"
    let piece ← getNat j "piece"
    if let .ok id := getStr j "id" then return .blockSrc spot piece id ((symOfName (← getStr j "sym")).getD .machete)
    else if let .ok n := getStr j "native" then return .blockNative spot piece n
    else if (j.getObjVal? "cards").isOk then return .blockCards spot piece cards
    else return .blockActive spot piece
  | "play" => return .play (← getStr j "id") (getStr j "target").toOption cards
  | "buy" => return .buy (← getStr j "target") (← parsePay (← j.getObjVal? "pay"))
  | "choose" => return .choose cards
  | "end" => return .endTurn ((getStrs j "discard").toOption.getD [])
  | other => throw s!"action kind {other} is not modelled"

/-! ## Writing -/

def joinCards (cs : List String) : String := "+".intercalate (sortStr cs)

/-- The comparison key of an action; buys and ends are compared by kind and target only. -/
def Action.key : Action → String
  | .move id sym p to => s!"move|{id}|{symName sym}|{p}|{to}"
  | .step to => s!"step|{to}"
  | .stop => "stop"
  | .cards p to cs => s!"cards|{p}|{to}|{joinCards cs}"
  | .native id p to => s!"native|{id}|{p}|{to}"
  | .blockSrc k p id sym => s!"blockade|{k}|{p}|{id}|{symName sym}"
  | .blockCards k p cs => s!"blockade|{k}|{p}|cards:{joinCards cs}"
  | .blockNative k p id => s!"blockade|{k}|{p}|native:{id}"
  | .blockActive k p => s!"blockade|{k}|{p}"
  | .play id target cs => s!"play|{id}|{target.getD ""}|{joinCards cs}"
  | .buy target _ => s!"buy|{target}"
  | .choose cs => s!"choose|{joinCards cs}"
  | .endTurn _ => "end"

def strs (xs : List String) : Json := Json.arr (xs.map Json.str).toArray

def optJson (x : Option String) : Json := match x with
  | some v => Json.str v
  | none => Json.null

/-- The parts of a situation the effect check compares, with every pile sorted. After a reshuffle the order of the
drawn cards is chance, so hand, draw and discard pile are compared as one pile plus their sizes. -/
def summary (s : Sit) : Json :=
  let piles : List (String × Json) :=
    if s.shuffled then
      [("cards", strs (sortStr (s.hand ++ s.drawPile ++ s.discard))), ("handSize", s.hand.length),
       ("drawSize", s.drawPile.length), ("discardSize", s.discard.length)]
    else [("hand", strs (sortStr s.hand)), ("draw", strs (sortStr s.drawPile)), ("discard", strs (sortStr s.discard))]
  let active : Json := match s.active with
    | some m => Json.mkObj [("id", m.id), ("sym", (m.sym.map symName).getD "free"), ("left", m.left), ("piece", m.piece)]
    | none => Json.null
  Json.mkObj (piles ++ [
    ("played", strs (sortStr s.played)), ("removed", strs (sortStr s.removed)), ("used", strs (sortStr s.used)),
    ("tokens", strs (sortStr s.tokens)),
    ("pieces", Json.arr (s.myPieces.map optJson).toArray),
    ("locks", Json.arr (s.locks.map fun l => strs (sortStr l)).toArray),
    ("caves", Json.arr ((s.caves.mergeSort fun a b => decide (a.1 ≤ b.1)).map fun (c, pile) =>
      Json.arr #[Json.str c, pile.length]).toArray),
    ("owners", Json.arr (s.blockades.map fun b => match b with
      | some { owner := some o, .. } => Lean.toJson o
      | _ => Json.null).toArray),
    ("owned", Json.arr ((s.owned.mergeSort fun a b => decide (a ≤ b)).map fun n => Lean.toJson n).toArray),
    ("active", active), ("bought", s.bought), ("passOccupied", s.passOcc), ("anySymbol", s.anySym),
    ("lastItem", optJson s.lastItem),
    ("pending", match s.pending with
      | some n => Lean.toJson n
      | none => Json.null),
    ("board", Json.arr (s.board.map optJson).toArray),
    ("piles", Json.arr ((s.piles.mergeSort fun a b => decide (a.1 ≤ b.1)).map fun (id, n) =>
      Json.arr #[Json.str id, n]).toArray),
    ("shuffled", s.shuffled)])

end Eldorado
