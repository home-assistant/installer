// Uses no packages: lokalise-live-keys.mjs runs before CI installs any.

// The characters the console font has, as console_font.rs loads it: with
// the half blocks of the logo in place of the integral halves. `psf` is a
// PSF1 font with a Unicode table.
export function fontCharacters(psf) {
  const glyphs = psf[2] & 0x01 ? 512 : 256;
  const characters = new Set();
  // A glyph's code points, then sequences the kernel can't use, then 0xffff
  let sequences = false;
  for (let at = 4 + glyphs * psf[3]; at + 1 < psf.length; at += 2) {
    const code = psf.readUInt16LE(at);
    if (code === 0xffff) sequences = false;
    else if (code === 0xfffe) sequences = true;
    else if (!sequences) characters.add(String.fromCharCode(code));
  }
  characters.delete("⌠");
  characters.delete("⌡");
  return characters.add("▀").add("▄");
}
