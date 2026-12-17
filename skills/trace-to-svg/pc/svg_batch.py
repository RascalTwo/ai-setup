# Runs inside WSL on the home PC (started by run.sh). One model load, many images: python svg_batch.py <out dir> <image>...
# Recipe is the Unlimited-SVG README's Transformers one: letterbox to a 2048 square, prompt "<image> SVG:", greedy decoding.
# Writes <stem>.svg for each good result and out/stats.json (rewritten after every image, so a killed run still reports).
import json, os, re, sys, time
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree
import torch
from PIL import Image, ImageOps
from safetensors import safe_open
from safetensors.torch import load_file
from transformers import AutoModel, AutoTokenizer

out_dir = Path(sys.argv[1]); out_dir.mkdir(parents=True, exist_ok=True)
images = sys.argv[2:]
max_new = int(os.environ.get("SVG_MAX_NEW", "30000"))
model_path = os.environ["SVG_MODEL_DIR"]

def flatten_alpha(image):
    if image.mode not in ("RGBA", "LA", "PA") and "transparency" not in image.info:
        return image.convert("RGB")
    rgba = image.convert("RGBA")
    white = Image.new("RGB", rgba.size, (255, 255, 255))
    white.paste(rgba, mask=rgba.getchannel("A"))
    return white

t0 = time.time()
tokenizer = AutoTokenizer.from_pretrained(model_path, trust_remote_code=True)
options = {"low_cpu_mem_usage": True}
weights = list(Path(model_path).glob("model*.safetensors"))
if len(weights) == 1:  # the single shard has no metadata, which low_cpu_mem_usage cannot load
    with safe_open(weights[0], framework="pt", device="cpu") as shard:
        if shard.metadata() is None:
            options = {"low_cpu_mem_usage": False, "state_dict": load_file(weights[0])}
model = AutoModel.from_pretrained(
    model_path, trust_remote_code=True, use_safetensors=True,
    torch_dtype=torch.bfloat16, attn_implementation="eager", **options,
).eval().cuda()
load_s = round(time.time() - t0, 1)
print(f"LOAD {load_s}s", flush=True)

original_generate = model.generate
def generate(*args, **kwargs):
    kwargs.pop("temperature", None)
    kwargs.update(max_new_tokens=max_new, no_repeat_ngram_size=0, do_sample=False, repetition_penalty=1)
    return original_generate(*args, **kwargs)
model.generate = generate

stats = []
for img in images:
    name = Path(img).stem
    t1 = time.time()
    s = dict(image=name, status="invalid", tokens=0, error=None)
    try:
        with TemporaryDirectory() as directory:
            prepared = Path(directory) / "input.png"
            with Image.open(img) as image:
                ImageOps.pad(flatten_alpha(ImageOps.exif_transpose(image)), (2048, 2048),
                             method=Image.Resampling.BICUBIC, color=(127, 127, 127)).save(prepared)
            with torch.inference_mode():
                raw = model.infer(tokenizer, prompt="<image> SVG:", image_file=str(prepared),
                                  output_path=directory, base_size=2048, image_size=2048,
                                  crop_mode=False, eval_mode=True)
        s["tokens"] = len(tokenizer(raw, add_special_tokens=False)["input_ids"])
        m = re.search(r"<svg\b.*?</svg>", raw, re.DOTALL)
        if m:
            ElementTree.fromstring(m.group())  # raises on bad XML
            (out_dir / f"{name}.svg").write_text(m.group(), encoding="utf-8")
            s["status"] = "ok"
        else:
            # No closing </svg>: the model ran into the token cap, or ended early.
            s["status"] = "truncated" if s["tokens"] >= max_new - 8 else "invalid"
            s["error"] = "no complete <svg>"
        if s["status"] != "ok":
            (out_dir / f"{name}.raw.txt").write_text(raw, encoding="utf-8")
    except Exception as e:  # one bad image (OOM, bad XML) must not lose the rest
        s["error"] = f"{type(e).__name__}: {e}"[:300]
        torch.cuda.empty_cache()
    s["seconds"] = round(time.time() - t1, 1)
    s["hit_cap"] = s["tokens"] >= max_new - 8
    stats.append(s); print("STAT", json.dumps(s), flush=True)
    (out_dir / "stats.json").write_text(json.dumps(dict(load_s=load_s, max_new=max_new, stats=stats), indent=1))
print("ALL_DONE", flush=True)
