# Darts Aim Optimizer

Find the five best places to aim on a dartboard for your throw pattern. Simulate scores or measure your spread from real throws.

Open **index.html** directly in a modern desktop browser, or put that single file on a static web server and open its address on your phone. The interface, calculations, background search worker and preset rankings are all included. Scores and recorded throws are processed in the browser.

## Desktop and phone controls

The layout follows the viewport on first use. Desktop shows the board and score beside the settings. On a phone, choose the mode from the dropdown above the board. Tap **Settings** at the bottom to adjust your throw, inspect rankings or manage a recording. **Back to board** returns to the same view and sample.

The device icon at the top right switches layouts. The browser remembers an override when local storage is available. Switching back to the layout that fits the current screen restores automatic switching.

Use **4×** to zoom around your aim point, or around the bull in Aim determination. Hold and drag with a finger or mouse to pan. A single tap or click still selects a target or records a landing. Press **4×** again to see the full board. Zoom and pan affect only the view.

## Using the board

- **Choose aim point** lets you click a location, then change spread or throw count while keeping that aim. The red dot marks the aim point. Coordinates are millimetres from the bull, with positive x to the right and positive y upward.
- **Find best targets** shows the five highest expected scores from distinct board groups. Each numbered wedge contributes its best location across singles, double and treble. Inner and outer bull contribute one candidate each. Select a numbered badge or a recommendation in the list. The red circle marks the exact aim point and a short line connects it to its badge. The expected score includes landings in every field and misses.
- **Hit density** shows where throws cluster. **Individual hits** shows the throws used for the finite average. With infinite throws it shows a labeled preview of 512 landings. Switching either overlay off and on preserves the sample. The board keeps a fixed scale as you change spreads, and every miss counts as zero.
- **Random** uses the browser’s cryptographic random-number generator. **Halton** maps a deterministic sequence in bases 2 and 3 through the same landing distribution. It gives more even coverage for numerical comparisons. Generating a new Halton batch advances along the sequence. **Infinite** calculates expected points by numerical integration.

## Aim determination

Aim every real throw at the center of the inner bull. Click or tap each landing once. For a miss outside the visible area, use **Enter a landing by coordinates** and measure from the bull in millimetres. You can undo the last entry. The recording stays available across modes and reloads in browsers that allow local storage for this file.

After 10 throws with measurable scatter, the first fitted profile appears. Each additional dart updates the fit using the whole recording. The app compares a circular Gaussian, a rotated elliptical Gaussian and a vertically skewed distribution with a downward tail. It uses the Bayesian information criterion (BIC) to balance fit against the number of parameters. Ten darts give a preliminary estimate. The preferred shape can change as you add more throws.

**Simulate my throw** opens the simulator with your profile. **Find best targets** runs a new search with it. You can also select **My measured throw** under Spread model in either mode. The same fitted spread and average landing offset apply at each new aim point. For example, a group that averages 8 mm right of the bull also averages 8 mm right of a new target in the simulation. This assumes your throw pattern transfers across the board.

The skew fit tries downward shape strengths 0.5, 1, 2, 4 and 8 with independent horizontal and vertical errors. The fit uses a minimum axis standard deviation of 0.5 mm (or 0.1% of the largest marginal sample standard deviation if greater) to handle near-collinear clicks. The panel flags fits that use this floor. Identical landings alone cannot determine a two-dimensional spread.

## Spread

The **50% radius** is the median distance from the *mean landing position*, including misses. A circular Gaussian has the same standard deviation σ along each axis and a 50% radius of σ × √(2 ln 2).

The elongated preset has twice as much vertical scatter as horizontal scatter. For a custom ellipse you can edit both axis standard deviations or edit the radius and axis ratio. Rotation turns the local axes counterclockwise in the board’s coordinates. Both representations describe the same distribution.

The downward-tailed preset uses an independent Gaussian horizontal error and a skew-normal vertical error. Its unrotated vertical standard deviation is twice its horizontal standard deviation, and its skew-normal shape parameter is −4. The positive tail-strength control sets the magnitude of the downward skew. Anchoring the mean or the mode at the aim point translates the distribution. These preset values are illustrative. Tibshirani, Price and Taylor investigated the distribution family and fitted individual players’ score data. [A statistician plays darts, sections 3–4](https://www.medicine.mcgill.ca/epidemiology/hanley/bios601/Likelihood/TibshiraniDartsArticle.pdf)

The board uses an idealized zero-width wire model. Its bull radii are 6.35 and 15.9 mm, treble radii 99.4 and 107.4 mm, double radii 162 and 170 mm, and face diameter 451 mm. These use the conventional 8 mm scoring beds and nominal outer dimensions. The scoring model assigns one field per impact and omits wire bounce-outs. [WDF playing rules, section 4](https://site.dartswdf.com/wp-content/uploads/2020/05/2018-02-28_WDF_Playing_and_Tournament_Rules_rev20.pdf#page=6)

## Rankings and development

The bundled table covers 13 radii from 2 to 800 mm for the circular and elongated presets and for both anchors of the downward-tailed preset. Other supported radii and shapes can be searched on demand. A worker computes a score map by correlating the board scores with the landing density, then refines each group's best location using direct integration. Very wide spreads can give practically identical scores for several wedges. Rankings are numerical estimates.

The editable sources are in `src/`. With Node.js installed, run the following from the project directory.

```sh
node --test tests/*.test.cjs
node scripts/build.cjs
```

After changing board geometry, model definitions or ranking calculations, run `node scripts/precompute.cjs` before rebuilding. End users need only the resulting HTML file.

## GitHub Pages

Keep the built `index.html` at the repository root alongside `LICENSE`, `README.md`, `src/`, `scripts/` and `tests/`. In **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, and save. Rebuild and commit `index.html` when you update the sources.

## License and numerical credits

Darts Aim Optimizer is licensed under the [Mozilla Public License 2.0](LICENSE). The standalone HTML includes the readable application code, numerical credits and full license text.

- The normal cumulative distribution function uses Hart’s rational approximation and the tail calculation described by Graeme West. [Better Approximations to Cumulative Normal Functions, Figure 2](https://s2.smu.edu/~aleskovs/emis/sqc2/accuratecumnorm.pdf#page=3)
- The inverse normal function uses Peter J. Acklam’s rational approximations for the central region and tails, followed by a Newton refinement. [Acklam’s algorithm and coefficients](https://stackedboxes.org/2017/05/01/acklams-normal-quantile-function/)
