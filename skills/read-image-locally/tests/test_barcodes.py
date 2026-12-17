#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["zxing-cpp==3.1.1", "pillow"]
# ///
"""barcodes.py on codes drawn here: pictures (turned, dark, none), videos where a code shows for a moment, and the two
skills using it. Needs ffmpeg. Run: uv run --script tests/test_barcodes.py"""
import contextlib, importlib.util, io, os, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock
import zxingcpp
from PIL import Image, ImageEnhance

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parent / "barcodes.py"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bc, vj = load("bc", ENGINE), load("vj", HERE.parent / "vision_judge.py")


def label(text, kind="EAN13", size=(640, 480)):
    code = zxingcpp.create_barcode(text, zxingcpp.BarcodeFormat[kind])
    arr = zxingcpp.write_barcode_to_image(code, scale=3)
    h, w = memoryview(arr).shape[:2]
    im = Image.frombytes("L", (w, h), bytes(memoryview(arr)))
    sheet = Image.new("L", size, 255)
    sheet.paste(im, ((size[0] - w) // 2, (size[1] - h) // 2))
    return sheet.convert("RGB")


class Barcodes(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def run_it(self, path):
        return subprocess.run(["uv", "run", "--quiet", "--script", str(ENGINE), str(path)], capture_output=True, text=True, encoding="utf-8")

    def video(self, frames, rate=10):
        for i, im in enumerate(frames):
            im.save(self.dir / f"f{i:03d}.png")
        out = self.dir / "v.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(rate), "-i", str(self.dir / "f%03d.png"), "-pix_fmt", "yuv420p", "-crf", "12", str(out)], check=True)
        return out

    def test_a_us_code_prints_the_12_digits_under_it(self):
        p = self.dir / "a.png"
        label("0884912379276").save(p)
        r = self.run_it(p)
        self.assertEqual((r.returncode, r.stdout), (0, "UPC-A 884912379276\n"))

    def test_other_kinds_and_several_in_one_picture(self):
        im = Image.new("RGB", (1300, 480), "white")
        im.paste(label("4006381333931"), (0, 0)); im.paste(label("https://x.y/z", "QRCode"), (650, 0))
        p = self.dir / "b.png"; im.save(p)
        self.assertEqual(set(bc.in_picture(p)), {"EAN-13 4006381333931", "QR https://x.y/z"})

    def test_turned_or_dark(self):
        im = label("0884912379276", size=(700, 700))
        for n, x in (("45", im.rotate(45, fillcolor="white", resample=Image.BILINEAR)), ("90", im.rotate(90)), ("dark", ImageEnhance.Brightness(im).enhance(0.08))):
            p = self.dir / f"{n}.png"; x.save(p)
            self.assertEqual(bc.in_picture(p), ["UPC-A 884912379276"], n)

    def test_none_prints_nothing(self):
        p = self.dir / "n.png"; Image.effect_noise((600, 400), 90).save(p)
        r = self.run_it(p)
        self.assertEqual((r.returncode, r.stdout), (0, ""))

    def test_a_code_that_shows_for_two_frames_of_a_video(self):
        blank = Image.new("RGB", (640, 480), "gray")
        out = bc.in_video(str(self.video([blank] * 25 + [label("0884912379276")] * 2 + [blank] * 13)))
        self.assertEqual(out, ["UPC-A 884912379276 first at 0:02.5, in 2 frames"])

    def test_the_code_seen_most_comes_first_and_a_weak_one_needs_two_frames(self):
        a, b, weak = label("0884912379276"), label("0884912484963"), label("96385074", "EAN8")
        out = bc.in_video(str(self.video([a, b, b, b, weak])))
        self.assertEqual([l.split()[1] for l in out], ["884912484963", "884912379276"])
        out = bc.in_video(str(self.video([weak, weak, a, b, b])))
        self.assertIn("96385074", " ".join(out))

    def test_a_misread_beside_the_real_code_is_dropped_and_a_lone_single_is_marked(self):
        # 2026-11-25, a real clip: 884912129512 in 43 frames, and 884012122512 in 1. Both pass the check digit.
        real, misread, other = label("0884912129512"), label("0884012122512"), label("0024100104437")
        out = bc.in_video(str(self.video([real] * 5 + [misread] + [real] * 5)))
        self.assertEqual([l.split()[1] for l in out], ["884912129512"])
        out = bc.in_video(str(self.video([real] * 5 + [other])))
        self.assertEqual([l.split()[1] for l in out], ["884912129512", "024100104437"])  # a different product
        self.assertIn("in 1 frame: unsure, it may be a misread", out[1])
        self.assertNotIn("unsure", out[0])

    def test_a_file_it_cannot_read(self):
        for name in ("x.mp4", "x.png"):
            p = self.dir / name; p.write_bytes(b"not media")
            r = self.run_it(p)
            self.assertEqual((r.returncode, r.stdout), (2, ""), name)
            self.assertIn("BARCODES_FAILED", r.stderr)

    def test_it_writes_nothing(self):
        p = self.dir / "a.png"; label("0884912379276").save(p)
        v = self.video([label("0884912379276")] * 3)
        before = sorted(os.listdir(self.dir))
        self.run_it(p); self.run_it(v)
        self.assertEqual(sorted(os.listdir(self.dir)), before)


class InTheSkill(unittest.TestCase):
    """What vision_judge does with it, with the model stubbed."""

    def judge(self, *args, found=("UPC-A 884912379276",), answer="a cereal box"):
        self.asked = []
        def call(model, b64s, prompt, want_json, think=None):
            self.asked.append(prompt)
            return answer, 0.1
        out = io.StringIO()
        with tempfile.TemporaryDirectory() as d, mock.patch.object(vj, "barcodes", lambda p: None if found is None else list(found)), \
                mock.patch.object(vj, "call", call), mock.patch.object(vj, "ollama_models", lambda: ["m"]):
            p = Path(d) / "a.png"; label("0884912379276").save(p)
            with mock.patch.object(sys, "argv", ["vj", str(p), "--models", "m", *args]), contextlib.redirect_stdout(out):
                try:
                    vj.main(); code = 0
                except SystemExit as e:
                    code = e.code or 0
        return code, out.getvalue()

    def test_barcodes_alone_asks_no_model(self):
        self.assertEqual(self.judge("--barcodes"), (0, "UPC-A 884912379276\n"))
        self.assertEqual(self.judge("--barcodes", found=()), (0, "no readable barcode\n"))
        self.assertEqual(self.judge("--barcodes", found=None)[0], 2)
        self.assertEqual(self.asked, [])

    def test_a_question_about_a_barcode_gets_the_real_digits(self):
        for q in ("What is the barcode?", "Read the UPC digits", "bar code please", "scan the QR"):
            code, out = self.judge("--prompt", q)
            self.assertTrue(out.startswith("[barcodes] UPC-A 884912379276\n"), out)
            self.assertIn("884912379276", self.asked[0])
        code, out = self.judge("--prompt", "What is the barcode?", found=("UPC-A 1 in 1 frame: unsure, it may be a misread",))
        self.assertIn("unless marked unsure", self.asked[0])
        code, out = self.judge("--prompt", "What is the barcode?", found=())
        self.assertIn("[barcodes] no readable barcode", out)
        self.assertNotIn("884912379276", self.asked[0])
        code, out = self.judge("--prompt", "What is the barcode?", found=None)  # no uv, say: the model still answers
        self.assertEqual((code, "a cereal box" in out), (0, True))

    def test_other_questions_do_not_run_it(self):
        for q in ("What colour is the box?", "Is this a supcase?"):
            self.assertNotIn("[barcodes]", self.judge("--prompt", q)[1])


if __name__ == "__main__":
    unittest.main()
