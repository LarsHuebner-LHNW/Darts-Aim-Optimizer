# Darts Aim Optimizer

Find the five best places to aim for your throw pattern, compare three-dart scores, practise across the board, and plan double-out finishes. You can measure your throw with real darts or start with a preset.

Open **index.html** directly in a modern desktop browser, or put that single file on a static web server and open its address on your phone. The interface, calculations, background search worker and preset rankings are all included. Scores and recorded throws are processed in the browser.

![Desktop target search showing five numbered aim points on the board and their expected points per dart in the results list.](docs/screenshots/best-targets.png)

With a circular 20 mm spread (50% radius), the best points in T19 and T20 both round to 19.79 expected points per dart.

## Desktop and phone controls

The layout follows the viewport on first use. Desktop shows the board and score beside the settings. On a phone, choose the mode from the dropdown above the board. Tap **Settings** at the bottom to adjust your throw, inspect rankings or manage a recording. **Back to board** returns to the same view and sample.

The device icon at the top right switches layouts. The browser remembers an override when local storage is available. Switching back to the layout that fits the current screen restores automatic switching.

Use **4×** to zoom around your aim point, or around the bull in Aim determination. Hold and drag with a finger or mouse to pan. A single tap or click still selects a target or records a landing. Press **4×** again to see the full board. Zoom and pan affect only the view.

<img src="docs/screenshots/choose-aim.png" alt="Phone layout showing a selected aim point, its hit density, individual simulated landings and the average score." width="320">

The phone example shows 100 Halton throws aimed at treble 20. The orange overlay shows the landing density for a circular 30 mm spread (50% radius).

## Using the board

- **Choose aim point** lets you click a location, then change spread or throw count while keeping that aim. The red dot marks the aim point. Coordinates are millimetres from the bull, with positive x to the right and positive y upward.
- **Find best targets** searches for the highest mean visit score, highest median visit score, or greatest chance of reaching a chosen total. Each numbered wedge contributes its best location across singles, double and treble. Inner and outer bull contribute one candidate each. A badge can sit in T1 if throws aimed there often land in more valuable neighbours. Select a badge or a result to see its exact aim point.
- **Hit density** shows where throws cluster. **Individual hits** shows the throws used for the finite average. With infinite throws it shows a labeled preview of 512 landings. Switching either overlay off and on preserves the sample. The board keeps a fixed scale as you change spreads, and every miss counts as zero.
- **Random** uses the browser’s cryptographic random-number generator. **Halton** maps a deterministic sequence in bases 2 and 3 through the same landing distribution. It gives more even coverage for numerical comparisons. Generating a new Halton batch advances along the sequence. **Infinite** calculates expected points by numerical integration.

## Aim determination

Aim every real throw at the center of the inner bull. Click or tap each landing once. For a miss outside the visible area, use **Enter a landing by coordinates** and measure from the bull in millimetres. You can undo the last entry. The recording stays available across modes and reloads in browsers that allow local storage for this file.

After 10 throws with measurable scatter, the first fitted profile appears. Each additional dart updates the fit using the whole recording. The app compares a circular Gaussian, a rotated elliptical Gaussian and a vertically skewed distribution with a downward tail. It uses the Bayesian information criterion (BIC) to balance fit against the number of parameters. Ten darts give a preliminary estimate. The preferred shape can change as you add more throws.

![Aim determination showing example landings around the bull and the fitted spread and average offset. The landings are synthetic.](docs/screenshots/aim-determination.png)

This example uses 24 synthetic landings to illustrate how the app estimates both the shape of the group and its offset from the bull.

**Simulate my throw** opens the simulator with your profile. **Find best targets** runs a new search with it. You can also select **My measured throw** under Spread model in either mode. The same fitted spread and average landing offset apply at each new aim point. For example, a group that averages 8 mm right of the bull also averages 8 mm right of a new target in the simulation. This assumes your throw pattern transfers across the board.

The skew fit tries downward shape strengths 0.5, 1, 2, 4 and 8 with independent horizontal and vertical errors. The fit uses a minimum axis standard deviation of 0.5 mm (or 0.1% of the largest marginal sample standard deviation if greater) to handle near-collinear clicks. The panel flags fits that use this floor. Identical landings alone cannot determine a two-dimensional spread.

## Optional Autodarts camera input

With an Autodarts Board Manager 2.1.0 setup, the cameras can enter your real throws in **Aim determination**, **Practice**, and **Checkouts**. Autodarts handles camera calibration and dart detection. The optional helper reads detected throws over your local network. The standalone HTML and GitHub Pages version still support manual entry.

1. Start detection in Autodarts. On the board computer, open the Darts Aim Optimizer project folder and run the following with **Node.js 22.4 or newer**. The helper uses Node’s built-in WebSocket client and needs no npm packages.

   ```sh
   node scripts/autodarts.cjs
   ```

2. Open the address printed by the helper (by default `http://127.0.0.1:8731/`). Choose **Aim determination**, or start a practice session or checkout visit. Under the board, open **Autodarts camera input** and select **Connect board**. Wait for **Connected** before throwing.
3. In aim determination, aim every dart at the inner bull. In practice, follow the red dot as it moves after each three-dart visit. In checkouts, the reported field advances the visit. Use the existing undo and manual controls to correct a misread. Changing modes or reloading the page disconnects camera input. Each helper serves one recording tab or device at a time.

**For a phone**, run `node scripts/autodarts.cjs --host 0.0.0.0` on the board computer and open the printed LAN address on your phone over the same Wi-Fi. This makes the helper available on your local network. **For a board on another computer**, pass its Board Manager address, for example `node scripts/autodarts.cjs --board http://192.168.1.20:3180`. Keep using the same browser and helper address to resume sessions. Browser storage is separate for the helper, GitHub Pages, and a directly opened file.

**What gets recorded.** The helper converts Autodarts coordinates to millimetres from the bull, using 170 mm for the outer double radius and positive Y toward 20. A measured off-board landing counts toward your spread. A bounce-out or failed detection scores zero in practice and checkouts and supplies no position for the fit. Practice uses the field Autodarts called for scoring and the measured coordinates for scatter, including when a point lies close to a wire. Before interpreting a small left/right or up/down bias, check camera calibration against a few known landing positions.

The integration reads the local Board Manager state and throw events. On connection or reconnection it takes the darts already present as a baseline. Clear the board normally between visits so the next set of darts can be distinguished from repeated camera snapshots. Compatibility was checked with a published Board Manager 2.1.0 recording and a simulated board. Other protocol versions and physical hardware need separate verification. [Autodarts Board Manager guide](https://docs.autodarts.com/getting-started/detection/autodarts-desktop/) · [Recorded 2.1.0 board events](https://github.com/Dennis-Otto/homedarts-for-autodarts/blob/main/tests/fixtures/board_manager_2.1.0_misses.jsonl)

## Spread

The **50% radius** is the median distance from the *mean landing position*, including misses. A circular Gaussian has the same standard deviation σ along each axis and a 50% radius of σ × √(2 ln 2).

The elongated preset has twice as much vertical scatter as horizontal scatter. For a custom ellipse you can edit both axis standard deviations or edit the radius and axis ratio. Rotation turns the local axes counterclockwise in the board’s coordinates. Both representations describe the same distribution.

The downward-tailed preset uses an independent Gaussian horizontal error and a skew-normal vertical error. Its unrotated vertical standard deviation is twice its horizontal standard deviation, and its skew-normal shape parameter is −4. The positive tail-strength control sets the magnitude of the downward skew. Anchoring the mean or the mode at the aim point translates the distribution. These preset values are illustrative. Tibshirani, Price and Taylor investigated the distribution family and fitted individual players’ score data. [A statistician plays darts, sections 3–4](https://www.medicine.mcgill.ca/epidemiology/hanley/bios601/Likelihood/TibshiraniDartsArticle.pdf)

The board uses an idealized zero-width wire model. Its bull radii are 6.35 and 15.9 mm, treble radii 99.4 and 107.4 mm, double radii 162 and 170 mm, and face diameter 451 mm. These use the conventional 8 mm scoring beds and nominal outer dimensions. The scoring model assigns one field per impact and omits wire bounce-outs. [WDF playing rules, section 4](https://site.dartswdf.com/wp-content/uploads/2020/05/2018-02-28_WDF_Playing_and_Tournament_Rules_rev20.pdf#page=6)

## Comparing three-dart visits

A scoring visit uses three independent darts aimed at the same spot with the same throw profile. At any one aim point, the expected visit score is exactly three times the expected score per dart. Two different aim points can have different means. Even when their means are equal, one might produce a steady run of middle scores while the other produces more low scores and more 100+ visits.

Choose **Find targets for** in the search settings to change which positions the app optimizes. The median is the first integer score at which the cumulative probability reaches 50%. Equal medians are ranked by higher unrounded mean. The threshold objective maximizes the probability of reaching **at least** your chosen score, including that score exactly.

The comparison plots the probability of every integer visit score from 0 to 180 for each of the five recommendations. Select two targets to overlay their distributions. Tap a chart or use the arrow keys to inspect a total. Each row gives the mean, median and chances of 100+, 140+ and 180. **Order rows** rearranges those same targets. **Practice selected targets** carries their exact aim coordinates into session setup.

![Visit score charts for a circular 20 mm spread, with T19 and T20 overlaid and all five recommendations shown on the same scale.](docs/screenshots/visit-comparison.png)

In this example, both T19 and T20 round to **59.4 points per visit**. T19 has the higher median (57 versus 55), while T20 has about a **15% chance of 100+** compared with about **4% for T19**.

For each aim the app computes a one-dart score distribution `p`, including zero for misses. The three-dart distribution is the convolution `p * p * p`. The displayed mean uses direct expected-score integration. For sufficiently smooth spreads the app integrates each scoring bed directly in polar coordinates, so even rare hits contribute. For tighter spreads the app can estimate field probabilities with deterministic Halton offsets. A zero in a sampled bin can mean the event was too rare to sample. [Visit calculations](src/visit.js)

## Practice sessions

Start with T20 and T19, import recommendations, or set one to seven exact points using the board or millimetre coordinates. **Map my board** uses the inner bull and two rows of trebles: T9, T20 and T4 above the bull, and T16, T3 and T15 below. Throw three darts at each point in turn. The red dot advances after each visit and the rotation repeats.

Tap each landing or enter its coordinates to measure your horizontal and vertical bias and spread at that target. For faster scoring, record just the field, including misses. All entries count towards points per dart and the fraction hitting the intended field. Only measured positions contribute to average offset from the aim, sample standard deviations on each axis, and median distance from the observed group's centre. The position count shows how many throws support those measurements.

Each named session saves its aims and a snapshot of the selected model, so later calibration changes preserve the original comparison. Undo corrects the last dart, including across a target change. Use the session selector to resume earlier sessions in the same browser.

## Checkout trainer

Select your measured throw or a preset, enter 2–170 points remaining and one to three darts, then choose **Plan visit**. The red dot marks the recommended aim. Record the **actual** field or tap the landing to see the next recommendation. A legal finish needs a double or inner bull. Overscoring, leaving one, and reaching zero on a single, treble or outer bull all bust. A bust restores the score at the beginning of the exercise visit.

The planner maximizes the estimated chance of finishing **this visit**. It evaluates each candidate aim using your probabilities for individual fields. For outcomes that leave another dart, it includes the best continuation for the new score. The result shows the estimated finish probability and up to twelve likely outcomes. A score with no legal finish in the darts available has no recommended checkout aim.

The planner checks a 30 mm grid plus points around scoring beds, with 438 candidates for a centred throw. It also checks aim points shifted to compensate for the model's mean offset, within 185 mm of the bull. For some players the red dot can lie outside the double ring. The trainer displays the physical aim point and, when it differs, the field containing the mean landing. Typical profiles use 8,192 Halton offsets per aim. A 50% radius of at least 170 mm with both axis standard deviations at least 15 mm triggers direct integration over the fields. [Checkout calculation](src/checkout.js)

## How Find best targets works

The **mean-score search** compares every 1 mm grid point inside the scoring circle, then refines the best point in each board group at submillimetre steps. Each field contributes its score multiplied by the probability of landing there under your throw model. Misses contribute zero. Mean points per dart and mean points per three-dart visit give the same order. Throw count, Random/Halton setting, screen size and zoom have no effect on the ranking.

1. **Sample the board.** The bull is at (0, 0). The default grid has 343 × 343 cell centres, from −171 to +171 mm along each axis. Exactly **90,785** centres lie on or inside the 170 mm outer double radius and qualify as aim points. To represent curved rings and slanted wires, each 1 mm square gets the average score at 6 × 6 evenly spaced subcell centres. Those 36 samples describe **where a dart lands** within the square. Candidate **aim points** are still 1 mm apart.
2. **Score all grid positions.** Imagine sliding your landing distribution across the board. At each aim point, multiply the board scores by the probability of landing at each offset and add them up. A fast Fourier transform (FFT) computes this weighted sum for all positions together using cross-correlation. The score map is zero-padded so throws past one edge cannot wrap onto the other. The landing density is normally sampled once per offset cell, or at 6 × 6 points when the smaller axis standard deviation is below 0.8 mm on the default grid.
3. **Refine 22 candidates.** Keep the highest-scoring grid point in each numbered wedge, with singles, doubles and trebles sharing that wedge. Inner and outer bull form two more groups. Starting at each group's winner, test the eight neighbouring positions that stay in the group. Repeat at successively halved step sizes, with up to eight passes per size. The smallest step is **0.125 mm**, or **1/128 mm (about 0.008 mm)** for a 50% radius of 10 mm or less. Tight spreads also get a second start at the scoring bed's centre, adjusted for measured bias when applicable.
4. **Return the top five.** Refinement evaluates the score against the mathematical ring and wedge boundaries. It splits each slice of the board into constant-score intervals, uses cumulative probabilities along one axis and adaptive numerical integration along the other. The final score for each of the 22 winners is recalculated this way, then the five highest are displayed.

**Preset and custom mean searches use the same algorithm.** The app ships with 52 sets of five results covering 13 radii from 2 to 800 mm for the circular and elongated presets and both anchors of the downward-tailed preset. An exact preset match loads those results immediately. Press **Find best targets** for a custom spread, measured profile, median or threshold search. Calculations run in a background browser worker.

**Median and threshold searches** evaluate the visit distribution at every position on a 4 mm grid inside the scoring circle, plus scoring-bed centres. Within each group, up to three promising starts are re-evaluated. The search refines the strongest candidate locally, checks the finalists and compares the winners across all groups. When both axis standard deviations are at least 8 mm, it integrates field probabilities directly throughout the search. For tighter profiles it uses 8,192 deterministic offsets for the map, 16,384 for refinement and 32,768 for verification. Numerically sensitive map cells get an additional evaluation at the verification budget. The mean search uses the same 8 mm rule for its final visit charts. Close probabilities and medians near a 50% boundary are sensitive to numerical resolution.

Run time depends on the spread and device. In a desktop Node.js check, median ranking took about 11 seconds for a circular 20 mm spread and 82 seconds for a strongly skewed 40 mm spread with a 0.15 axis ratio and tail strength 8. The progress indicator and **Cancel search** button stay available during a search.

**Show aim tolerance** shades grid cells whose objective value is within the chosen loss of the best recommendation. For example, a one-point allowance on mean visit score admits cells expected to give up at most one point over three darts. For a probability, one percentage point of loss from 24% means 23% or better. The orange hit density shows where one aim sends your darts. The blue tolerance region shows where you can move your aim. Pale blue flags cells whose numerical uncertainty overlaps the cutoff in a median or threshold search. Select a recommendation to see how far you can move left, right, up or down before first leaving the estimated region. These distances reflect the map's grid spacing and assume the selected throw model throughout.

### How sensitive are the results to the grid spacing?

Halving the starting grid spacing to **0.5 mm** increases the eligible aim points from **90,785 to 363,145**. In the following comparisons, both searches refined their candidates and returned the same five groups in the same order. Each column gives the largest change among the five recommendations.

| Throw model and 50% radius | Aim position change | Expected points per dart change |
| --- | ---: | ---: |
| Circular, 2 mm | 0 mm | 0 |
| Elongated, 40 mm (2:1, unrotated) | 0.73 mm | 0.00081 |
| Downward-tailed, 35 mm (2:1, rotated 23°, tail strength 4, mode anchored) | 1.15 mm | 0.00091 |
| Circular, 800 mm | 2.10 mm | <0.000001 |

The 800 mm case illustrates a flat score map. The largest position change was about 2 mm, yet every score changed by less than a millionth of a point. Only the starting grid is searched exhaustively. Finer steps explore the neighbourhood of each candidate, so a smaller step does not guarantee that the reported aim lies within that distance of the true optimum. These four comparisons are spot checks. [Search implementation](src/rank.js) · [Expected-score integration](src/model.js) · [Automated resolution check for the 40 mm ellipse](tests/rank.test.cjs)

## Development

The editable sources are in `src/`. With Node.js installed, run the following from the project directory.

```sh
node --test tests/*.test.cjs
node scripts/build.cjs
```

After changing board geometry, model definitions or the mean-score ranking algorithm, run `node scripts/precompute.cjs` before rebuilding. Run `node scripts/build.cjs --check` to check that the standalone file matches its sources. Manual play needs only the resulting HTML file. Camera input also uses `scripts/autodarts.cjs` and `scripts/autodarts-events.cjs` on the helper computer.

## GitHub Pages

Keep the built `index.html` at the repository root alongside `LICENSE`, `README.md`, `src/`, `scripts/` and `tests/`. Include `docs/screenshots/` so GitHub displays the images in this README. In **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, and save. Rebuild and commit `index.html` when you update the sources.

## License and numerical credits

Darts Aim Optimizer is licensed under the [Mozilla Public License 2.0](LICENSE). The standalone HTML includes the readable application code, numerical credits and full license text.

- The normal cumulative distribution function uses Hart’s rational approximation and the tail calculation described by Graeme West. [Better Approximations to Cumulative Normal Functions, Figure 2](https://s2.smu.edu/~aleskovs/emis/sqc2/accuratecumnorm.pdf#page=3)
- The inverse normal function uses Peter J. Acklam’s rational approximations for the central region and tails, followed by a Newton refinement. [Acklam’s algorithm and coefficients](https://stackedboxes.org/2017/05/01/acklams-normal-quantile-function/)
