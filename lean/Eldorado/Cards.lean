/-
Card and cave token data of the base game. Every value is read from research/base-rules.md,
cited as (R n). Used by Rules.lean for movement power, coin value and single-use items.
-/
namespace Eldorado

/-- The three power symbols (R 5.1). -/
inductive Sym where
  | machete
  | coin
  | paddle
  deriving DecidableEq, Repr, Inhabited

/-- Card colour (R 2, R 3.1). White cards are jokers, purple cards are actions. -/
inductive Color where
  | green
  | yellow
  | blue
  | white
  | purple
  deriving DecidableEq, Repr, Inhabited

/-- One card type: colour, symbols, power, purchase price and the single-use item mark (R 3.1). -/
structure CardDef where
  color : Color
  syms : List Sym
  power : Nat
  price : Nat
  item : Bool
  deriving Repr, Inhabited

/-- One cave token type: symbols and power (R 8.4). Tokens without a symbol have power 0. -/
structure TokenDef where
  syms : List Sym
  power : Nat
  deriving Repr, Inhabited

/-- Every symbol, for the jokers (R 3.1 "machete or paddle or coin"). -/
def allSyms : List Sym := [.machete, .coin, .paddle]

/-- Starting cards (R 2) and the 18 market cards (R 3.1). Starting cards have no price. -/
def cardDef? : String → Option CardDef
  | "explorer" => some ⟨.green, [.machete], 1, 0, false⟩
  | "traveler" => some ⟨.yellow, [.coin], 1, 0, false⟩
  | "sailor" => some ⟨.blue, [.paddle], 1, 0, false⟩
  | "scout" => some ⟨.green, [.machete], 2, 1, false⟩
  | "trailblazer" => some ⟨.green, [.machete], 3, 3, false⟩
  | "pioneer" => some ⟨.green, [.machete], 5, 5, false⟩
  | "giant_machete" => some ⟨.green, [.machete], 6, 3, true⟩
  | "captain" => some ⟨.blue, [.paddle], 3, 2, false⟩
  | "photographer" => some ⟨.yellow, [.coin], 2, 2, false⟩
  | "journalist" => some ⟨.yellow, [.coin], 3, 3, false⟩
  | "treasure_chest" => some ⟨.yellow, [.coin], 4, 3, true⟩
  | "millionaire" => some ⟨.yellow, [.coin], 4, 5, false⟩
  | "jack" => some ⟨.white, allSyms, 1, 2, false⟩
  | "adventurer" => some ⟨.white, allSyms, 2, 4, false⟩
  | "prop_plane" => some ⟨.white, allSyms, 4, 4, true⟩
  | "transmitter" => some ⟨.purple, [], 0, 4, true⟩
  | "cartographer" => some ⟨.purple, [], 0, 4, false⟩
  | "compass" => some ⟨.purple, [], 0, 2, true⟩
  | "scientist" => some ⟨.purple, [], 0, 4, false⟩
  | "travel_log" => some ⟨.purple, [], 0, 3, true⟩
  | "native" => some ⟨.purple, [], 0, 5, false⟩
  | _ => none

/-- The 14 cave token kinds of the base game (R 8.4). -/
def tokenDef? : String → Option TokenDef
  | "t_machete1" => some ⟨[.machete], 1⟩
  | "t_machete2" => some ⟨[.machete], 2⟩
  | "t_machete3" => some ⟨[.machete], 3⟩
  | "t_coin1" => some ⟨[.coin], 1⟩
  | "t_coin2" => some ⟨[.coin], 2⟩
  | "t_paddle1" => some ⟨[.paddle], 1⟩
  | "t_paddle2" => some ⟨[.paddle], 2⟩
  | "t_draw" => some ⟨[], 0⟩
  | "t_remove" => some ⟨[], 0⟩
  | "t_replace" => some ⟨[], 0⟩
  | "t_keep" => some ⟨[], 0⟩
  | "t_pass" => some ⟨[], 0⟩
  | "t_native" => some ⟨[], 0⟩
  | "t_symbol" => some ⟨[], 0⟩
  | _ => none

/-- Cave token ids start with "t_", the same naming the engine's save format uses. -/
def isToken (id : String) : Bool := id.startsWith "t_"

/-- Card data, or a blank purple card for an id the model does not know. -/
def card (id : String) : CardDef := (cardDef? id).getD ⟨.purple, [], 0, 0, false⟩

/-- Token data, or a blank token for an id the model does not know. -/
def token (id : String) : TokenDef := (tokenDef? id).getD ⟨[], 0⟩

/-- Symbols and power of a card or token played for movement or coins (R 5.2, R 8.4). -/
def symsOf (id : String) : List Sym := if isToken id then (token id).syms else (card id).syms

def powerOf (id : String) : Nat := if isToken id then (token id).power else (card id).power

/-- Cards and tokens that move a piece one space ignoring its requirements (R 5.5, R 8.4 Native). -/
def isNative (id : String) : Bool := id == "native" || id == "t_native"

/-- The six market piles that start on the board, in board order (R 3.4). -/
def boardStart : List String :=
  ["scout", "trailblazer", "jack", "photographer", "treasure_chest", "transmitter"]

end Eldorado
