/-
Rule properties proved about the model in Rules.lean. They hold for every situation, not only the tested ones.
-/
import Eldorado.Rules

namespace Eldorado
namespace Sit

/-- A space a piece may enter is never a mountain (R 5.4). -/
theorem mem_targets (s : Sit) (a c : String) (h : c ∈ s.targets a) : (s.hexOf c).terrain ≠ .mountain := by
  unfold targets enterable at h
  simp only [List.mem_filter, Bool.and_eq_true, bne_iff_ne, ne_eq] at h
  exact h.2.2.1.1

/-- Ways to enter a space all name that space and none is a purchase. -/
theorem enterActs_shape (s : Sit) (p : Nat) (dst : String) :
    ∀ b ∈ s.enterActs p dst, b.dest = some dst ∧ b.isBuy = false := by
  intro b hb
  simp only [enterActs, List.mem_append, List.mem_map] at hb
  rcases hb with (⟨_, _, rfl⟩ | ⟨_, _, rfl⟩) | ⟨_, _, rfl⟩ <;> exact ⟨rfl, rfl⟩

theorem blockadeActs_shape (s : Sit) (p k : Nat) : ∀ b ∈ s.blockadeActs p k, b.dest = none ∧ b.isBuy = false := by
  intro b hb
  simp only [blockadeActs] at hb
  split at hb
  · simp at hb
  · simp only [List.mem_append, List.mem_map] at hb
    rcases hb with (⟨_, _, rfl⟩ | ⟨_, _, rfl⟩) | ⟨_, _, rfl⟩ <;> exact ⟨rfl, rfl⟩

theorem playActs_shape (s : Sit) : ∀ b ∈ s.playActs, b.dest = none ∧ b.isBuy = false := by
  intro b hb
  simp only [playActs, List.mem_map] at hb
  obtain ⟨_, _, rfl⟩ := hb
  exact ⟨rfl, rfl⟩

/-- Every legal action either moves onto a space a piece may enter, or moves nothing; and every legal purchase is
one `buyActs` offers. -/
theorem legal_shape (s : Sit) (a : Action) (ha : a ∈ s.legal) :
    (∃ c, ∃ dst ∈ s.targets c, a.dest = some dst) ∨ (a.dest = none ∧ (a.isBuy = true → a ∈ s.buyActs)) := by
  unfold legal at ha
  split at ha
  · simp only [pendingActs, List.mem_flatMap, List.mem_map] at ha
    obtain ⟨_, _, _, _, rfl⟩ := ha
    exact Or.inr ⟨rfl, by simp [Action.isBuy]⟩
  · split at ha
    · rename_i m _
      simp only [activeActs, List.mem_append, List.mem_singleton] at ha
      rcases ha with ha | rfl
      · simp only [moreActs] at ha
        split at ha
        · simp at ha
        · rename_i c _
          simp only [List.mem_append, List.mem_map, List.mem_filter] at ha
          rcases ha with ⟨dst, ⟨hdst, _⟩, rfl⟩ | ⟨_, _, rfl⟩
          · exact Or.inl ⟨c, dst, hdst, rfl⟩
          · exact Or.inr ⟨rfl, by simp [Action.isBuy]⟩
      · exact Or.inr ⟨rfl, by simp [Action.isBuy]⟩
    · simp only [freeActs, List.mem_append, List.mem_flatMap, List.mem_singleton] at ha
      rcases ha with ((⟨x, _, hb⟩ | hb) | hb) | rfl
      · split at hb
        · simp at hb
        · rename_i c _
          rw [List.mem_append, List.mem_flatMap, List.mem_flatMap] at hb
          rcases hb with ⟨dst, hdst, hb⟩ | ⟨k, _, hb⟩
          · exact Or.inl ⟨c, dst, hdst, (s.enterActs_shape x.1 dst a hb).1⟩
          · have h := s.blockadeActs_shape x.1 k a hb
            exact Or.inr ⟨h.1, by simp [h.2]⟩
      · have h := s.playActs_shape a hb
        exact Or.inr ⟨h.1, by simp [h.2]⟩
      · exact Or.inr ⟨by simp only [buyActs, List.mem_map] at hb; obtain ⟨_, _, rfl⟩ := hb; rfl, fun _ => hb⟩
      · exact Or.inr ⟨rfl, by simp [Action.isBuy]⟩

/-- No legal action ever moves a piece onto a mountain (R 5.4). -/
theorem legal_dest_not_mountain (s : Sit) (a : Action) (c : String) (ha : a ∈ s.legal) (hd : a.dest = some c) :
    (s.hexOf c).terrain ≠ .mountain := by
  rcases s.legal_shape a ha with ⟨src, dst, hdst, h⟩ | ⟨h, _⟩
  · rw [h] at hd
    cases hd
    exact s.mem_targets src _ hdst
  · rw [h] at hd
    cases hd

/-- Once a card was bought this turn, no purchase is legal (R 6: up to 1 card per turn). -/
theorem no_second_buy (s : Sit) (h : s.bought = true) : ∀ a ∈ s.legal, a.isBuy = false := by
  intro a ha
  rcases s.legal_shape a ha with ⟨_, _, _, hd⟩ | ⟨_, hbuy⟩
  · cases a <;> simp_all [Action.dest, Action.isBuy]
  · cases hb : a.isBuy
    · rfl
    · have := hbuy hb
      simp [buyActs, h] at this

/-- A purchase marks the turn as having bought (R 6). With `no_second_buy`, a turn never buys twice. -/
theorem buy_sets_bought (s : Sit) (target : String) (pay : List Pay) :
    (s.apply (.buy target pay)).bought = true := by
  simp [apply, doBuy, takeBought]

/-- A played cave token leaves the player's tokens and goes out of the game, never to the hand or a pile (R 8.3). -/
theorem token_leaves (s : Sit) (t : String) (h : isToken t = true) :
    (s.spend t).tokens = s.tokens.erase t ∧ (s.spend t).used = t :: s.used ∧ (s.spend t).hand = s.hand ∧
      (s.spend t).discard = s.discard ∧ (s.spend t).played = s.played ∧ (s.spend t).drawPile = s.drawPile := by
  simp [spend, h]

end Sit
end Eldorado
