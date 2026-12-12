"""Decode one staged upload and analyze the audio that will be served to the room."""

import json
import os
import resource
import subprocess
import sys

MAX_SECONDS = 600
SAMPLE_RATE = 22050

resource.setrlimit(resource.RLIMIT_AS, (4 << 30, 4 << 30))
resource.setrlimit(resource.RLIMIT_CPU, (85, 90))
resource.setrlimit(resource.RLIMIT_FSIZE, (40 << 20, 40 << 20))


def ffmpeg(*args):
    return subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
         "-threads", "1", *args],
        check=True, stdout=subprocess.PIPE,
    ).stdout


def main():
    input_format = sys.argv[1]
    ffmpeg("-f", input_format, "-i", "/work/input", "-map", "0:a:0",
           "-map_metadata", "-1", "-map_chapters", "-1", "-t", str(MAX_SECONDS + 1),
           "-ac", "2", "-ar", "44100", "-b:a", "160k", "-f", "mp3", "/work/track.mp3")
    pcm = ffmpeg("-f", "mp3", "-i", "/work/track.mp3", "-ac", "1",
                 "-ar", str(SAMPLE_RATE), "-f", "f32le", "pipe:1")
    duration = len(pcm) / (4 * SAMPLE_RATE)
    if not 0.5 <= duration <= MAX_SECONDS:
        raise ValueError("Audio must be between 0.5 and 600 seconds")
    if "--skip-analysis" in sys.argv:
        return

    # This is optional for playback. A failed model or a weak grid still allows a normal fade.
    beats, downbeats = [], []
    try:
        import numpy as np
        import torch
        from beat_this.inference import Audio2Beats

        torch.set_num_threads(1)
        torch.set_num_interop_threads(1)
        model = Audio2Beats(checkpoint_path="/model.ckpt", device="cpu", dbn=False)
        beats, downbeats = model(np.frombuffer(pcm, dtype="<f4").copy(), SAMPLE_RATE)
        beats, downbeats = beats.tolist(), downbeats.tolist()
    except Exception as error:
        print(f"Beat analysis failed: {error}", file=sys.stderr)

    print(json.dumps({"duration": duration, "beats": beats, "downbeats": downbeats}))


if __name__ == "__main__":
    main()
