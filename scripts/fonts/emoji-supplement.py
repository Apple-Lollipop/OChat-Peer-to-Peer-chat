"""Build the small Ochat emoji supplement from our 36×36 flat SVG paths.

Run with Python 3.12 and the same FontTools 4.67.0, brotli 1.2.1 and
uharfbuzz 0.57.0 used to package the existing input font.
"""
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree

import uharfbuzz as hb
from fontTools.colorLib.builder import buildCOLR, buildCPAL
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path

directory = Path(__file__).resolve().parents[2] / "ui/vendor/unicode"
glyphs = {".notdef": TTGlyphPen(None).glyph()}
sequences = {}
layers = {}
palette = []
cmap = {}


def shape(data, flipped):
    pen = TTGlyphPen(None)
    curves = Cu2QuPen(pen, max_err=0.5)
    matrix = (-32, 0, 0, -32, 1216, 926) if flipped else (32, 0, 0, -32, 64, 926)
    parse_path(data, TransformPen(curves, matrix))
    return pen.glyph()


for file in sorted((directory / "svg").glob("*.svg")):
    sequence = tuple(int(cp, 16) for cp in file.stem.split("-"))
    name = "uni" + file.stem.replace("-", "_")
    sequences[sequence] = name
    if len(sequence) == 1:
        cmap[sequence[0]] = name
    svg = ElementTree.parse(file).getroot()
    assert svg.attrib["viewBox"] == "0 0 36 36"
    group = svg.find("{*}g")
    flipped = group is not None
    if flipped:
        assert group.attrib["transform"] == "matrix(-1 0 0 1 36 0)"
    layers[name] = []
    for index, path in enumerate(svg.iter("{http://www.w3.org/2000/svg}path")):
        assert set(path.attrib) == {"fill", "d"}
        color = tuple(component / 255 for component in bytes.fromhex(path.attrib["fill"][1:])) + (1.0,)
        if color not in palette:
            palette.append(color)
        layer = f"{name}.layer{index}"
        glyphs[layer] = shape(path.attrib["d"], flipped)
        layers[name].append((layer, palette.index(color)))
    # Provide an ordinary outline too, for a client with no COLR support.
    glyphs[name] = glyphs[layers[name][0][0]]

for tone in range(0x1F3FB, 0x1F400):
    cmap[tone] = f"skin{tone:05X}"
    glyphs[cmap[tone]] = TTGlyphPen(None).glyph()

builder = FontBuilder(1024, isTTF=True)
builder.setupGlyphOrder(list(glyphs))
builder.setupCharacterMap(cmap)
builder.setupGlyf(glyphs)
builder.setupHorizontalMetrics({
    name: (0 if name.startswith("skin") else 1280, getattr(glyph, "xMin", 0))
    for name, glyph in glyphs.items()
})
builder.setupHorizontalHeader(ascent=950, descent=-250)
builder.setupNameTable({
    "familyName": "Ochat Supplement", "styleName": "Regular",
    "uniqueFontIdentifier": "OchatSupplement-1.0", "fullName": "Ochat Supplement",
    "psName": "OchatSupplement", "version": "Version 1.0",
    "description": "Original Ochat artwork for the additional Unicode 18 emoji."
})
builder.setupOS2(sTypoAscender=950, sTypoDescender=-250, usWinAscent=950, usWinDescent=250)
builder.setupPost()
font = builder.font
font["COLR"] = buildCOLR(layers, version=0)
font["CPAL"] = buildCPAL([palette])
rules = "\n".join(
    f"sub {cmap[seq[0]]} {cmap[seq[1]]} by {name};"
    for seq, name in sequences.items() if len(seq) == 2
)
builder.addOpenTypeFeatures("feature ccmp {\n" + rules + "\n} ccmp;")
font.recalcTimestamp = False
font["head"].created = font["head"].modified = 3_900_000_000
raw = BytesIO()
font.save(raw)
shaper = hb.Font(hb.Face(raw.getvalue()))
for sequence, name in sequences.items():
    buf = hb.Buffer()
    buf.add_codepoints(list(sequence))
    buf.guess_segment_properties()
    hb.shape(shaper, buf)
    assert [g.codepoint for g in buf.glyph_infos] == [font.getGlyphID(name)], name
font.flavor = "woff2"
destination = directory / "OchatSupplement.woff2"
font.save(destination)
print(f"{len(sequences)} sequences verified, {destination.stat().st_size} bytes")
