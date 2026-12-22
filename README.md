<img src="icons/icon-192.png" width="96" alt="FFTInspect icon: bars following a sinc function">

# FFTInspect

Live Fourier transforms on an iPhone: microphone spectrum and spectrogram, accelerometer and gyroscope spectrum, and the 2D transform of the camera image. It is a web app without dependencies or a build step. All data stays on the phone; a content security policy blocks requests to other hosts.

![Audio, motion and camera modes side by side](docs/modes.png)

*Audio, motion and camera mode, shown with the built-in demo signals.*

## Install

1. On your iPhone, open **<https://julienkluge.github.io/FFTInspect/>** in Safari.
2. Tap Share → Add to Home Screen.
3. Start FFTInspect from the Home Screen and allow access to the microphone, motion sensors or camera when asked.

It is free, needs no account, and also runs offline after the first start. Updates load automatically when you are online.

## Use

- Drag to pan, pinch to zoom, double-tap to reset the zoom, tap for a cursor.
- **Band** (audio, motion): drag the two edges to integrate the power spectral density between them.
- **Radial** (camera): mean power on rings of equal spatial frequency.
- **Freeze** keeps the last data. Settings, zoom and cursors still work on it.
- **Reset** clears zoom, cursor, averages and peak hold.
- Image and CSV export are at the end of the settings.

### Camera views

![Magnitude with radial profile, magnitude times phase colour, and magnitude beside phase](docs/camera-views.png)

*Left: magnitude with the ring mean. Middle: brightness shows magnitude, colour shows phase. Right: magnitude and phase as separate plots.*

## Conventions

- Forward transform `X[k] = Σ x[n] exp(−2πi kn/N)`.
- *Amplitude* is the peak amplitude of a sine at that frequency, corrected for the window's coherent gain. A full-scale sine is 0 dBFS. Not calibrated to dB SPL.
- *Spectral density* is one-sided and corrected for the window's noise bandwidth. For audio it is relative to a full-scale sine.
- Δf in the header is 1/(window length). Zero padding only interpolates; it does not improve resolution.
- In the X, Y, Z view, peaks, band, cursor and spectrogram use the summed power of the three axes, which does not depend on the phone's orientation.
- Camera frequencies are in cycles per pixel of the FFT input. Angles are counter-clockwise from the horizontal. Phase is referenced to the image centre. Averaging applies to power, not to phase.

## Limits

- Safari delivers motion data at about 60 Hz, so spectra end near 30 Hz. Faster vibrations may alias.
- "Whole frame, scaled" shrinks the image before the transform, so fine patterns can alias. "Centre, 1:1 pixels" avoids that.
- Exposure, focus and sharpening stay under iOS control.

## Development

`node --test` runs the numerical tests. `python -m http.server`, then `http://localhost:8000/?demo`, shows synthetic signals: 440 Hz, 1318.5 Hz and a sweep; 7.3, 14.6 and 2.1 Hz; a moving grating with a disc.
