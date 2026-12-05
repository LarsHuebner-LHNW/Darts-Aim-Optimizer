# Darts Aim Optimizer TODO

## Three-dart score comparison

- [x] Plot the probability of each whole-number visit total from 0 to 180 for the five recommended aim points. Use a shared score axis and probability scale. Allow players to select which targets to compare.
- [x] Model a scoring visit as three independent darts thrown at the same aim point with the same spread and bias. If the one-dart score distribution is `p`, the visit distribution is its threefold convolution `p * p * p`.
- [x] Support three ranking objectives: mean visit score, median visit score, and the chance of reaching a chosen total. Search across the board for each objective and retain the best five distinct board groups. Sorting five already selected targets is a separate comparison control.
- [x] Use the lower 50th percentile for the median, defined as the smallest integer visit score whose cumulative probability reaches 50%. Use higher unrounded mean as the tie-break for equal medians. Show chances of 100+, 140+ and 180 alongside mean and median.

## Aim tolerance

- [x] Show the region of aim points within a player-chosen loss relative to the optimum for their throw model. Express loss in points per dart or visit for a score objective, and percentage points for a probability objective. Keep the existing landing-density overlay available separately.

## Practice sessions

- [x] Support one to seven targets, defaulting to a two-target comparison. Carry exact recommended aim coordinates into practice and allow custom targets.
- [x] Offer a board-coverage preset with inner bull, an upper row of T9, T20 and T4, and a lower row of T16, T3 and T15. These mirrored groups allow opposite-side comparisons at the same distance from the bull.
- [x] Rotate targets by three-dart visit, save and resume sessions locally, and compare predicted and observed results. Accept quick field entry for scoring or board taps for millimetre measurements. Show each target’s dart count, average offset from the intended aim, and spread around the group’s own centre.

## Personalized checkout trainer

- [x] Given the remaining score, darts in hand and measured throw model, recommend an aim point that maximizes the chance of finishing this visit. Apply double-out and bust rules, show checkout probability and common follow-ups, and recalculate after the actual landing.

## Deferred

- [ ] Estimate how stable target rankings are when the calibration sample is resampled and the throw model refitted.
