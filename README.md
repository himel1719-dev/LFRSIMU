# LFR code simulator

Test and fix line follower robot code in the browser, before you touch the real robot.

Paste an Arduino, ESP32 or STM32 BluePill sketch. The simulator reads the pins, builds the matching robot, drives it on a track, and shows which line of code made it leave the line.

![The simulator running a 14-sensor robot](screenshot.png)

## Features

- **Builds the robot from your code.** Finds sensors, motor pins, driver, buttons and analog multiplexers.
- **Behaves like the board.** 16-bit `int`, PWM limits, array bounds, uninitialised variables, `delay()` and `Serial` timing.
- **Explains failures.** Shows when it failed, the code line, the reason and what to change.
- **Auto fix.** Changes the code, tests each change in the simulator, and keeps only what helps.
- **42-run test.** Varies battery, light, motor strength, start position and grip to catch faults that only appear sometimes.
- **Any track.** Eight ready tracks, a photo of your own, or one you draw, with inverse areas and a finish box.
- **Checkpoints.** Drag the robot anywhere, or start from a numbered checkpoint.
- **Graphs.** Plots motor output and your own variables, with a serial monitor.

## Run it

There is nothing to install or build.

1. Download the repository.
2. Open `index.html` in a recent version of Chrome, Edge, Firefox or Safari.

To run it from a local server instead:

```
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

Your code stays in your browser. Nothing is uploaded.

## Use it

1. **Code:** press "New code" and paste your sketch.
2. **Robot:** check the pins, then enter your real battery, motor RPM, wheel and sensor sizes.
3. **Track:** pick, upload or draw a track, and set the line width.
4. Press **Run**.
5. **Bugs:** read what went wrong, or press **Auto fix**.

The full guide is in the Manual tab.

## Supported hardware

| Part | Supported |
|---|---|
| Boards | Uno, Nano, Mega, ESP32, STM32 BluePill |
| Motor drivers | L298N, L293D, TB6612, DRV8833, BTS7960 |
| Sensors | Digital IR, analog IR, QTR arrays, arrays behind a multiplexer |
| Libraries | QTRSensors, AFMotor, Servo, PID, U8g2 (timing only) |

## Limits

- It is a model. Results are only as good as the sizes you enter, so always confirm on the real robot.
- Encoders, obstacle sensors, loose wires and damaged parts are not simulated.
- It supports the parts of C++ that robot sketches normally use, not the whole language.
- PWM set directly through timer registers is not read. Use `analogWrite`.

## Files

| File | What it does |
|---|---|
| `index.html` | Page, styles and manual |
| `app.js` | Interface, replay, checkpoints, auto fix flow |
| `engine.js` | Compiles and runs the sketch |
| `sim.js` | Tracks, robot physics, pin detection, bug report |
| `fix.js` | Code repair rules |
| `samples.js` | Sketches in the Sample menu |
| `worker.js` | Runs simulations in the background |
| `examples/` | The same sketches as `.ino` files, plus a repaired one |
| `tests/` | Automatic checks: `node tests/test.js` |
