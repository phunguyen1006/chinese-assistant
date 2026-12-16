"""Isolated, offline espeak-ng synthesis on Linux using the host library."""

import ctypes as c
import sys
import wave

lib = c.CDLL("libespeak-ng.so.1")
rate = lib.espeak_Initialize(2, 0, None, 0)
if rate <= 0 or lib.espeak_SetVoiceByName(b"cmn") != 0:
    raise SystemExit(1)
pcm = []


@c.CFUNCTYPE(c.c_int, c.c_void_p, c.c_int, c.c_void_p)
def callback(buf, n, evt):
    if buf and n > 0:
        pcm.append(c.string_at(buf, n * 2))
    return 0


lib.espeak_SetSynthCallback(callback)
lib.espeak_SetParameter(1, 135, 0)
text = sys.stdin.buffer.read(12000)
if lib.espeak_Synth(text, len(text) + 1, 0, 1, 0, 1, None, None) != 0 or not pcm:
    raise SystemExit(2)
with wave.open(sys.stdout.buffer, "wb") as f:
    f.setparams((1, 2, rate, 0, "NONE", "NONE"))
    f.writeframes(b"".join(pcm))
