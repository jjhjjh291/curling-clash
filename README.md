# Curling Clash

A complete, original, offline curling game. The source entry point is
`main.ts` (TypeScript) in the repository root; the compiled `main.js` is
committed next to it, so there is no build step, no dependencies, no network
access, no accounts, and no tracking.

## Play

Open `index.html` in any modern desktop browser. It loads the local
`main.js` bundle and also works from a local file with the network switched
off.

## Build (optional, for development)

```sh
bun build main.ts --outfile main.js --target browser
# or: tsc main.ts --outFile main.js --target es2020 --module none
```

## Modes

- **Vs AI** — three difficulties (Chill / Club / Pro). The AI draws to the
  button, throws guards, and attempts takeouts.
- **2 Players** — hot-seat play on one keyboard and mouse.

## Match format

- 4 ends, 4 stones per side per end, alternating throws.
- Standard curling scoring: the side with the stone closest to the button
  scores one point for each of its stones closer than the opponent's best.
- Stones stopping before the hog line, crossing the back line, or leaving
  the sheet sideways are removed from play.

## Controls

| Action | Input |
| --- | --- |
| Aim | Move the mouse over the ice, use the angle slider, or `←` / `→` |
| Weight (power) | Hold `Space` to charge and release to throw, or use the slider + Release button |
| Curl (spin) | Spin slider or `A` / `D` |
| Sweep | Hold `S`, hold the Sweep button, or hold the mouse on the ice while your stone slides |
| Throw | `Enter` or the Release button |

Sweeping reduces ice friction and straightens the curl, just like the real
thing — use it to rescue a stone that is dying short of the house.

## Physics

- Ice friction decelerates every stone; heavier shots travel further.
- Spin produces lateral curl that grows as the stone slows down.
- Equal-mass elastic collisions transfer momentum, enabling takeouts,
  raises, and freezes.
- The dotted aim guide simulates friction and curl (but not collisions),
  so reading the ice still matters.

## Files

- `main.ts` — TypeScript source entry point (all game logic and rendering).
- `main.js` — compiled browser bundle, committed so the game runs offline
  with no build step.
- `index.html` — page shell and styles; loads the local `main.js`.
- `README.md` — this file.
- `LICENSE` — MIT License (an OSI-approved open source license).

[![make.fun](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125)
![rank](https://make.fun/badge/best-curling-game-20261228-2125/jjhjjh291/curling-clash/rank.svg)
![reward](https://make.fun/badge/best-curling-game-20261228-2125/jjhjjh291/curling-clash/reward.svg)
