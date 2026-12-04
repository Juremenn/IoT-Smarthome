#!/usr/bin/env python3
"""
Edge-TTS Neural Speech Synthesizer for Kirana Dewi (Rumah Joglo).

Reads UTF-8 text from stdin and prints a base64 MP3 string to stdout.
Logs diagnostic failure details to stderr for server observability.
"""

import asyncio
import base64
import os
import sys

DEFAULT_VOICE = os.environ.get("EDGE_TTS_VOICE") or "id-ID-GadisNeural"
DEFAULT_RATE = os.environ.get("EDGE_TTS_RATE") or "+5%"


async def _synth_bytes_async(text: str, voice: str = DEFAULT_VOICE, rate: str = DEFAULT_RATE) -> bytes:
    import edge_tts

    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    chunks = []
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio" and chunk.get("data"):
            chunks.append(chunk["data"])
    return b"".join(chunks)


def synthesize_mp3_base64(
    text: str,
    voice: str = DEFAULT_VOICE,
    rate: str = DEFAULT_RATE,
    timeout_sec: float = 5.5,
):
    clean = " ".join(str(text or "").split()).strip()
    if not clean:
        return None
    try:
        async def _runner():
            return await asyncio.wait_for(_synth_bytes_async(clean, voice=voice, rate=rate), timeout=timeout_sec)

        raw = asyncio.run(_runner())
        if not raw:
            sys.stderr.write("[edge-tts] empty audio stream returned\n")
            return None
        return base64.b64encode(raw).decode("ascii")
    except TimeoutError:
        sys.stderr.write(f"[edge-tts] timed out after {timeout_sec:.1f}s (voice={voice})\n")
        return None
    except ModuleNotFoundError as exc:
        sys.stderr.write(f"[edge-tts] package not installed: {exc}\n")
        return None
    except Exception as exc:
        sys.stderr.write(f"[edge-tts] {type(exc).__name__}: {exc}\n")
        return None


def main() -> int:
    voice = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else DEFAULT_VOICE
    rate = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else DEFAULT_RATE
    text = sys.stdin.read().strip()
    if not text:
        sys.stderr.write("[edge-tts] empty stdin text\n")
        return 1
    b64 = synthesize_mp3_base64(text, voice=voice, rate=rate, timeout_sec=5.5)
    if not b64:
        return 2
    sys.stdout.write(b64)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
