/-
The rules of one turn of the base game with the Caves variant, as a pure model.
`legal` lists what the acting player may do, `apply` carries out one action, `payValid` checks a purchase.
Rule sources are cited as (R n) for research/base-rules.md. Points the rulebooks leave open follow the engine's
`DEFAULT_RULINGS` in src/engine/game.ts and say so.
-/
import Std.Data.HashMap
import Eldorado.Cards

namespace Eldorado

/-- Space types (R 5.1). `start` is a starting space, `other` anything the model does not know. -/
inductive Terrain where
  | jungle
  | village
  | water
  | rubble
  | basecamp
  | mountain
  | start
  | other
  deriving DecidableEq, Repr, Inhabited

/-- One space of the map: terrain, power (number of symbols), whether it shows a cave, whether it is a finishing space. -/
structure Hex where
  terrain : Terrain := .mountain
  cost : Nat := 0
  cave : Bool := false
  finish : Bool := false
  deriving Repr, Inhabited

/-- The map: spaces, neighbours, and the blockade spot that lies on an edge "a|b" (R 7.2). -/
structure GameMap where
  hexes : Std.HashMap String Hex
  adjacent : Std.HashMap String (List String)
  edgeSpot : Std.HashMap String Nat

/-- A blockade on its spot; `owner` is the player who removed it (R 7.3). -/
structure Blockade where
  num : Nat
  terrain : Terrain
  cost : Nat
  owner : Option Nat
  deriving Repr, Inhabited

/-- The card or token whose movement is under way and its unspent power. `sym = none` is a Native step (R 5.2, 5.5). -/
structure Active where
  id : String
  sym : Option Sym
  left : Nat
  piece : Nat
  deriving Repr, Inhabited, BEq

/-- One card or token given to pay for a purchase, at full coin value or as half a coin (R 6). -/
structure Pay where
  id : String
  half : Bool
  deriving Repr, Inhabited, BEq

/--
A game situation seen from the acting player. Piles are lists with the top card first.
`pieces` holds every player's pieces (for occupied spaces); `locks` the caves each of the actor's pieces
already explored and has not yet moved away from (R 8.2).
-/
structure Sit where
  map : GameMap
  current : Nat
  pieces : List (List (Option String))
  locks : List (List String)
  hand : List String
  drawPile : List String
  discard : List String
  played : List String
  tokens : List String
  removed : List String
  used : List String
  owned : List Nat
  blockades : List (Option Blockade)
  caves : List (String × List String)
  board : List (Option String)
  piles : List (String × Nat)
  active : Option Active
  bought : Bool
  passOcc : Bool
  anySym : Bool
  lastItem : Option String
  pending : Option Nat
  shuffled : Bool := false

/-- What a player can do. Every action of the engine's base game has a counterpart here. -/
inductive Action where
  | move (id : String) (sym : Sym) (piece : Nat) (to : String)
  | step (to : String)
  | stop
  | cards (piece : Nat) (to : String) (cs : List String)
  | native (id : String) (piece : Nat) (to : String)
  | blockSrc (spot piece : Nat) (id : String) (sym : Sym)
  | blockCards (spot piece : Nat) (cs : List String)
  | blockNative (spot piece : Nat) (id : String)
  | blockActive (spot piece : Nat)
  | play (id : String) (target : Option String) (cs : List String)
  | buy (target : String) (pay : List Pay)
  | choose (cs : List String)
  | endTurn (discard : List String)
  deriving Repr, Inhabited

/-- The space an action moves a piece onto, if any. -/
def Action.dest : Action → Option String
  | .move _ _ _ to => some to
  | .step to => some to
  | .cards _ to _ => some to
  | .native _ _ to => some to
  | _ => none

def Action.isBuy : Action → Bool
  | .buy _ _ => true
  | _ => false

/-- The symbol that pays for a landscape space (R 5.1). Rubble and base camp take any cards instead. -/
def symOf : Terrain → Option Sym
  | .jungle => some .machete
  | .village => some .coin
  | .water => some .paddle
  | _ => none

/-! ## Small list helpers -/

def sortStr (xs : List String) : List String := xs.mergeSort (fun a b => decide (a ≤ b))

def distinct (xs : List String) : List String := xs.eraseDups

def indexed {α : Type} (xs : List α) : List (Nat × α) := (List.range xs.length).zip xs

/-- Removes each listed card once from `from`. -/
def eraseAll (src : List String) (cs : List String) : List String := cs.foldl List.erase src

/-- True when `part` fits inside `whole` as a multiset. -/
def subBag (part whole : List String) : Bool :=
  (part.foldl (fun acc c => acc.bind fun w => if w.contains c then some (w.erase c) else none)
    (some whole)).isSome

/-- Every way to pick `k` of the list, keeping order. -/
def pick : List String → Nat → List (List String)
  | _, 0 => [[]]
  | [], _ + 1 => []
  | x :: xs, k + 1 => (pick xs k).map (x :: ·) ++ pick xs (k + 1)

/-- Distinct multisets of `k` cards from a hand, each sorted. -/
def combos (hand : List String) (k : Nat) : List (List String) := (pick (sortStr hand) k).eraseDups

def setAt {α : Type} (xs : List α) (i : Nat) (f : α → α) : List α :=
  (indexed xs).map fun (j, x) => if j == i then f x else x

/-! ## Reading the situation -/

namespace Sit

def hexOf (s : Sit) (c : String) : Hex := (s.map.hexes.get? c).getD {}

def adj (s : Sit) (c : String) : List String := (s.map.adjacent.get? c).getD []

def myPieces (s : Sit) : List (Option String) := (s.pieces[s.current]?).getD []

def pieceHex (s : Sit) (p : Nat) : Option String := (s.myPieces[p]?).getD none

def lockOf (s : Sit) (p : Nat) : List String := (s.locks[p]?).getD []

/-- The blockade on a spot while nobody has removed it yet (R 7.3). -/
def standing (s : Sit) (k : Nat) : Option Blockade :=
  match s.blockades[k]? with
  | some (some b) => if b.owner.isNone then some b else none
  | _ => none

/-- True when no standing blockade lies between two neighbouring spaces (R 7.3). -/
def isOpen (s : Sit) (a b : String) : Bool :=
  match s.map.edgeSpot.get? (a ++ "|" ++ b) with
  | none => true
  | some k => (s.standing k).isNone

def occupied (s : Sit) (c : String) : Bool := s.pieces.any (·.any (· == some c))

/--
A space a piece may move onto, before paying (R 5.4): never a mountain; not an occupied space unless the
pass-occupied token was played (R 8.4). Ending on an occupied space with that token, and a Native moving onto one
after it, are NOT VERIFIED; the engine allows both. Starting spaces cannot be entered: NOT VERIFIED (R 5.6), engine
ruling `enterStartSpaces: false`.
-/
def enterable (s : Sit) (c : String) : Bool :=
  let h := s.hexOf c
  h.terrain != .mountain && h.terrain != .start && (s.passOcc || !s.occupied c)

/-- Neighbours a piece on `a` may move onto (R 5.2, 5.4, 7.3). -/
def targets (s : Sit) (a : String) : List String :=
  (s.adj a).filter fun b => s.isOpen a b && s.enterable b

/-- Standing blockades on the edges around a space (R 7.3). -/
def spotsAround (s : Sit) (a : String) : List Nat :=
  ((s.adj a).filterMap fun b =>
      match s.map.edgeSpot.get? (a ++ "|" ++ b) with
      | some k => if (s.standing k).isSome then some k else none
      | none => none).eraseDups

/--
One card or token pays for a landscape space or blockade of `cost` with `sym` when it shows that symbol and its
power is at least the cost (R 5.2). After the change-symbol token any card counts as that symbol, but not another
token (R 8.4; NOT VERIFIED, engine ruling).
-/
def canPower (s : Sit) (id : String) (sym : Sym) (cost : Nat) : Bool :=
  powerOf id ≥ cost && ((symsOf id).contains sym || (s.anySym && !isToken id))

/--
Cards and tokens that can pay for movement now. Cards only before buying: the rulebook says to move first and
then buy, and moving after buying is NOT VERIFIED (R 4, R 10 q1), engine ruling `moveAfterBuy: false`.
Tokens may be played any time in the turn (R 8.3).
-/
def sources (s : Sit) : List String :=
  (if s.bought then [] else (distinct s.hand).filter (powerOf · > 0)) ++
    (distinct s.tokens).filter (powerOf · > 0)

/-- Native cards and tokens held. A purple card may be played any time in the turn (R 3.3), a token too (R 8.3). -/
def frees (s : Sit) : List String := distinct ((s.hand ++ s.tokens).filter isNative)

/-! ## Legal actions -/

/-- Cards and tokens that pay for a landscape space or blockade of this terrain and power, with the symbol used (R 5.2). -/
def payers (s : Sit) (terrain : Terrain) (cost : Nat) : List (String × Sym) :=
  match symOf terrain with
  | some sym => ((s.sources).filter fun id => s.canPower id sym cost).map fun id => (id, sym)
  | none => []

/-- Card sets that pay for a rubble or base camp space: as many cards as its power, any cards (R 5.3). Not after buying. -/
def cardSets (s : Sit) (terrain : Terrain) (cost : Nat) : List (List String) :=
  if !s.bought && (terrain == .rubble || terrain == .basecamp) then combos s.hand cost else []

/-- Ways to enter space `to` with piece `p` from rest (R 5.2, 5.3, 5.5). -/
def enterActs (s : Sit) (p : Nat) (to : String) : List Action :=
  let h := s.hexOf to
  (s.payers h.terrain h.cost).map (fun x => .move x.1 x.2 p to) ++
    (s.cardSets h.terrain h.cost).map (fun cs => .cards p to cs) ++
    (s.frees).map fun id => .native id p to

/-- Ways to remove a standing blockade next to piece `p` (R 7.3): like a space of its terrain and power; a rubble
blockade takes any cards like a rubble space; the Native tears down any blockade (R 3.3). -/
def blockadeActs (s : Sit) (p : Nat) (k : Nat) : List Action :=
  match s.standing k with
  | none => []
  | some b =>
    (s.payers b.terrain b.cost).map (fun x => .blockSrc k p x.1 x.2) ++
      (s.cardSets b.terrain b.cost).map (fun cs => .blockCards k p cs) ++
      (s.frees).map fun id => .blockNative k p id

/-- Market piles that may be bought: on the board, or any pile while a board spot is vacant (R 3.5). -/
def buyable (s : Sit) : List String :=
  (s.piles.filter fun (id, n) => n > 0 && (s.board.contains (some id) || s.board.contains none)).map (·.1)

/--
Most a player can pay, in half coins (R 6): a card with a coin symbol is worth its power, any other card ½.
Coin tokens are worth their power (R 8.4). Other tokens cannot pay, not even ½: NOT VERIFIED (R 10 q10), engine ruling.
After the change-symbol token one card without a coin symbol may pay its full power (R 8.4).
-/
def maxHalves (s : Sit) : Nat :=
  let cardValue := fun id => if (card id).syms.contains .coin then 2 * powerOf id else 1
  let base := (s.hand.map cardValue).sum + ((s.tokens.filter fun t => (token t).syms.contains .coin).map fun t =>
    2 * powerOf t).sum
  let bonus :=
    if s.anySym then
      ((s.hand.filter fun id => !(card id).syms.contains .coin && powerOf id > 0).map fun id => 2 * powerOf id - 1).foldl max 0
    else 0
  base + bonus

/-- Purchases on offer: one per turn (R 6), for any pile the player can afford. -/
def buyActs (s : Sit) : List Action :=
  (if s.bought then [] else (s.buyable).filter fun id => s.maxHalves ≥ 2 * (card id).price).map fun id => .buy id []

/-- Purple cards played for their text (R 3.2), as card, market target and cards named. The Native is a move. -/
def cardPlays (s : Sit) : List (String × Option String × List String) :=
  (distinct s.hand).flatMap fun id =>
    if ["cartographer", "compass", "scientist", "travel_log"].contains id then [(id, none, [])]
    else if id == "transmitter" then (s.piles.filter (·.2 > 0)).map fun x => (id, some x.1, [])
    else []

/--
Cave tokens played for their text (R 8.4): draw, pass occupied (once a turn is enough), change symbol (for the next
card), keep item (only right after an item was used), remove a card, replace 1 to 4 cards (D17 "1 to 4").
-/
def tokenPlays (s : Sit) : List (String × Option String × List String) :=
  (distinct s.tokens).flatMap fun id =>
    if id == "t_draw" then [(id, none, [])]
    else if id == "t_pass" then (if s.passOcc then [] else [(id, none, [])])
    else if id == "t_symbol" then (if s.anySym then [] else [(id, none, [])])
    else if id == "t_keep" then (if s.lastItem.isSome then [(id, none, [])] else [])
    else if id == "t_remove" then (distinct s.hand).map fun c => (id, none, [c])
    else if id == "t_replace" then
      ((List.range (min 4 s.hand.length)).flatMap fun k => combos s.hand (k + 1)).map fun cs => (id, none, cs)
    else []

def playActs (s : Sit) : List Action := (s.cardPlays ++ s.tokenPlays).map fun x => .play x.1 x.2.1 x.2.2

/-- Everything allowed with no movement under way and no choice pending. -/
def freeActs (s : Sit) : List Action :=
  let pieceActs := (indexed s.myPieces).flatMap fun x =>
    match x.2 with
    | none => []
    | some c => (s.targets c).flatMap (s.enterActs x.1) ++ (s.spotsAround c).flatMap (s.blockadeActs x.1)
  pieceActs ++ s.playActs ++ s.buyActs ++ [.endTurn []]

/-- A step the card under way can still pay for: same symbol, power left at least the space's power (R 5.2). -/
def stepOk (s : Sit) (m : Active) (to : String) : Bool :=
  match m.sym with
  | none => m.left > 0
  | some sym => symOf (s.hexOf to).terrain == some sym && (s.hexOf to).cost ≤ m.left

def blockOk (s : Sit) (m : Active) (k : Nat) : Bool :=
  match s.standing k, m.sym with
  | none, _ => false
  | some _, none => m.left > 0
  | some b, some sym => symOf b.terrain == some sym && b.cost ≤ m.left

/-- Options while a card's movement is under way, without `stop`. -/
def moreActs (s : Sit) (m : Active) : List Action :=
  match s.pieceHex m.piece with
  | none => []
  | some c =>
    ((s.targets c).filter (s.stepOk m)).map .step ++
      ((s.spotsAround c).filter (s.blockOk m)).map fun k => .blockActive k m.piece

/-- While a card's movement is under way the player may go on or stop; stopping loses the rest (R 5.2). -/
def activeActs (s : Sit) (m : Active) : List Action := s.moreActs m ++ [.stop]

/-- Scientist and Travel Log: remove up to `max` cards from hand (R 3.2). -/
def pendingActs (s : Sit) (max : Nat) : List Action :=
  (List.range (Nat.min max s.hand.length + 1)).flatMap fun k => (combos s.hand k).map .choose

def legal (s : Sit) : List Action :=
  match s.pending with
  | some max => s.pendingActs max
  | none =>
    match s.active with
    | some m => s.activeActs m
    | none => s.freeActs

/-! ## Carrying out actions -/

/-- Draws one card from the top of the draw pile; an empty pile is first refilled from the discard pile (R 4 phase 3). -/
def drawOne (s : Sit) : Sit :=
  match s.drawPile with
  | c :: rest => { s with drawPile := rest, hand := s.hand ++ [c] }
  | [] =>
    match sortStr s.discard with
    | c :: rest => { s with drawPile := rest, discard := [], hand := s.hand ++ [c], shuffled := true }
    | [] => s

def drawN (s : Sit) : Nat → Sit
  | 0 => s
  | n + 1 => (s.drawOne).drawN n

/--
Uses a card or token. A token leaves the game (R 8.3). A card leaves the hand; an item is removed from the game,
any other card lies above the board until phase 2 (R 3.1, R 4). The change-symbol effect is used up by the next card.
-/
def spend (s : Sit) (id : String) : Sit :=
  if isToken id then
    { s with tokens := s.tokens.erase id, used := id :: s.used,
             lastItem := if id == "t_keep" then s.lastItem else none }
  else
    let s := { s with hand := s.hand.erase id, anySym := false }
    if (card id).item then { s with removed := id :: s.removed, lastItem := some id }
    else { s with played := id :: s.played, lastItem := none }

def setPiece (s : Sit) (p : Nat) (at? : Option String) : Sit :=
  { s with pieces := setAt s.pieces s.current fun ps => setAt ps p fun _ => at? }

def setLock (s : Sit) (p : Nat) (lock : List String) : Sit :=
  { s with locks := setAt s.locks p fun _ => lock }

/-- Moves a piece; a piece on a finishing space goes on to El Dorado and leaves the map (R 5.6, 9.1). -/
def movePiece (s : Sit) (p : Nat) (to : String) : Sit :=
  if (s.hexOf to).finish then (s.setPiece p none).setLock p [] else s.setPiece p (some to)

/-- Takes the top token of a cave, if any is left (R 8.2). -/
def takeCave (s : Sit) (cave : String) : Sit :=
  match (s.caves.lookup cave) with
  | some (t :: rest) =>
    { s with tokens := s.tokens ++ [t],
             caves := s.caves.map fun (c, pile) => if c == cave then (c, rest) else (c, pile) }
  | _ => s

/--
Ends the movement of one card (R 8.2): the piece explores every cave next to it that no standing blockade cuts off,
unless it has not stopped away from that cave since it last explored it.
-/
def completeMovement (s : Sit) (p : Nat) : Sit :=
  let s := { s with active := none }
  match s.pieceHex p with
  | none => s
  | some here =>
    let near := (s.adj here).filter fun c => (s.hexOf c).cave && s.isOpen here c
    let (s, lock) := near.foldl
      (fun (acc : Sit × List String) cave =>
        if acc.2.contains cave then acc else (acc.1.takeCave cave, acc.2 ++ [cave]))
      (s, s.lockOf p)
    s.setLock p (lock.filter near.contains)

/-- Ends the movement when the card under way can do nothing more. -/
def settle (s : Sit) : Sit :=
  match s.active with
  | none => s
  | some m => if (s.pieceHex m.piece).isNone || (s.moreActs m).isEmpty then s.completeMovement m.piece else s

/-- One step of the card under way: its power drops by the space's power, a Native step by one (R 5.2, 5.5). -/
def stepTo (s : Sit) (to : String) : Sit :=
  match s.active with
  | none => s
  | some m =>
    let left := if m.sym.isNone then m.left - 1 else m.left - (s.hexOf to).cost
    let s := { s with active := some { m with left := left } }
    (s.movePiece m.piece to).settle

/-- The player takes the blockade (R 7.3). -/
def own (s : Sit) (k : Nat) : Sit :=
  match s.blockades[k]? with
  | some (some b) =>
    { s with blockades := setAt s.blockades k fun _ => some { b with owner := some s.current },
             owned := b.num :: s.owned }
  | _ => s

def blockCost (s : Sit) (k : Nat) : Nat := match s.blockades[k]? with
  | some (some b) => b.cost
  | _ => 0

/-- Takes cards from the hand for a rubble or base camp space or a rubble blockade (R 5.3). -/
def payCards (s : Sit) (cs : List String) (basecamp : Bool) : Sit :=
  let s := { s with hand := eraseAll s.hand cs, anySym := false, lastItem := none }
  if basecamp then { s with removed := cs.reverse ++ s.removed } else { s with played := cs.reverse ++ s.played }

/-- Transmitter: a card from any pile goes to the discard pile; an emptied board pile leaves a vacant spot (R 3.2, 3.5). -/
def transmit (s : Sit) (target : String) : Sit :=
  let emptied := s.piles.any fun (id, n) => id == target && n ≤ 1
  { s with piles := s.piles.map (fun (id, n) => if id == target then (id, n - 1) else (id, n)),
           board := if emptied then s.board.map (fun b => if b == some target then none else b) else s.board,
           discard := s.discard ++ [target] }

/-- The effect of a purple card or cave token after it was spent (R 3.2, R 8.4). -/
def effect (s : Sit) (id : String) (target : Option String) (cs : List String) (kept : Option String) : Sit :=
  match id with
  | "cartographer" => s.drawN 2
  | "compass" => s.drawN 3
  | "scientist" => { s.drawN 1 with pending := some 1 }
  | "travel_log" => { s.drawN 2 with pending := some 2 }
  | "transmitter" => match target with
    | some t => s.transmit t
    | none => s
  | "t_draw" => s.drawN 1
  | "t_pass" => { s with passOcc := true }
  | "t_symbol" => { s with anySym := true }
  | "t_keep" => match kept with
    | some item => { s with removed := s.removed.erase item, played := item :: s.played, lastItem := none }
    | none => s
  | "t_remove" => { s with hand := eraseAll s.hand cs, removed := cs ++ s.removed }
  | "t_replace" => { s with hand := eraseAll s.hand cs, played := cs.reverse ++ s.played }.drawN cs.length
  | _ => s

/-- The bought card goes to the discard pile; a pile taken from beside the board moves onto a vacant spot (R 3.5, 6). -/
def takeBought (s : Sit) (target : String) : Sit :=
  let onBoard := s.board.contains (some target)
  let left := ((s.piles.lookup target).getD 0) - 1
  let piles := s.piles.map fun (id, n) => if id == target then (id, n - 1) else (id, n)
  let board :=
    if onBoard then (if left == 0 then s.board.map fun b => if b == some target then none else b else s.board)
    else if left > 0 then
      match (indexed s.board).find? (·.2.isNone) with
      | some (i, _) => setAt s.board i fun _ => some target
      | none => s.board
    else s.board
  { s with piles := piles, board := board, discard := s.discard ++ [target], bought := true }

/--
Pays for a purchase (R 6): half coins go above the board, cards at full value are spent (an item used at full
value leaves the game, R 10 item 1). The change-symbol effect ends with the purchase.
-/
def doBuy (s : Sit) (target : String) (pay : List Pay) : Sit :=
  let ordered := pay.filter (fun (e : Pay) => isToken e.id) ++ pay.filter (fun (e : Pay) => !isToken e.id)
  let s := ordered.foldl
    (fun s e => if e.half then { s with hand := s.hand.erase e.id, played := e.id :: s.played } else s.spend e.id) s
  let items := pay.filter fun e => !e.half && !isToken e.id && (card e.id).item
  let s := { s with anySym := false, lastItem := items.getLast?.map (fun (e : Pay) => e.id) }
  s.takeBought target

/--
Carries out a legal action. Ending the turn (R 4 phases 2 and 3): played cards and the chosen hand cards go to the
discard pile, then the hand is drawn up to 4; a hand of 4 or more draws nothing (R 4, R23 wording).
-/
def apply (s : Sit) : Action → Sit
  | .move id sym p to =>
    let s := s.spend id
    { s with active := some ⟨id, some sym, powerOf id, p⟩ }.stepTo to
  | .step to => s.stepTo to
  | .stop => match s.active with
    | some m => s.completeMovement m.piece
    | none => s
  | .cards p to cs =>
    ((s.payCards cs ((s.hexOf to).terrain == .basecamp)).movePiece p to).completeMovement p
  | .native id p to =>
    let s := s.spend id
    { s with active := some ⟨id, none, 1, p⟩ }.stepTo to
  | .blockSrc k p id sym =>
    let cost := s.blockCost k
    let s := s.spend id
    ({ s with active := some ⟨id, some sym, powerOf id - cost, p⟩ }.own k).settle
  | .blockCards k p cs => ((s.payCards cs false).own k).completeMovement p
  | .blockNative k p id =>
    let s := s.spend id
    { s with active := some ⟨id, none, 0, p⟩ }.own k |>.settle
  | .blockActive k _ => match s.active with
    | some m =>
      let left := if m.sym.isNone then m.left - 1 else m.left - s.blockCost k
      ({ s with active := some { m with left := left } }.own k).settle
    | none => s
  | .play id target cs =>
    let kept := s.lastItem
    (s.spend id).effect id target cs kept
  | .buy target pay => s.doBuy target pay
  | .choose cs => { s with hand := eraseAll s.hand cs, removed := cs.reverse ++ s.removed, pending := none }
  | .endTurn ds =>
    let s := { s with discard := s.discard ++ s.played.reverse ++ ds, played := [], hand := eraseAll s.hand ds }
    { s.drawN (4 - s.hand.length) with
      active := none, bought := false, passOcc := false, anySym := false, lastItem := none, pending := none }

/--
Checks a purchase (R 3.5, 6): no movement or choice under way, nothing bought yet this turn, the pile is on offer,
the player holds what they pay with, and the coins reach the price. Each card is worth its coin power or ½ coin;
a coin token its power and never ½ (NOT VERIFIED, engine ruling). After the change-symbol token one card without a
coin symbol may pay its power (R 8.4).
-/
def payValid (s : Sit) (target : String) (pay : List Pay) : Bool :=
  let cardsPaid := (pay.filter (fun (e : Pay) => !isToken e.id)).map (fun (e : Pay) => e.id)
  let tokensPaid := (pay.filter (fun (e : Pay) => isToken e.id)).map (fun (e : Pay) => e.id)
  let value := pay.foldl
    (fun (acc : Option (Nat × Bool)) e => acc.bind fun (total, wild) =>
      if e.half then (if isToken e.id then none else some (total + 1, wild))
      else if (symsOf e.id).contains .coin then some (total + 2 * powerOf e.id, wild)
      else if wild && !isToken e.id && powerOf e.id > 0 then some (total + 2 * powerOf e.id, false)
      else none)
    (some (0, s.anySym))
  s.pending.isNone && s.active.isNone && !s.bought && (s.buyable).contains target &&
    subBag cardsPaid s.hand && subBag tokensPaid s.tokens &&
    match value with
    | some (total, _) => total ≥ 2 * (card target).price
    | none => false

end Sit

end Eldorado
