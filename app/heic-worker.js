// Opens an iPhone photo (HEIC) away from the page, so the page never freezes. Started by photo.js only when needed.
importScripts('/app/vendor/libheif/libheif.js');
onmessage = async e => {
  try {
    const lib = typeof libheif === 'function' ? await libheif() : libheif;
    const img = new lib.HeifDecoder().decode(new Uint8Array(e.data))[0], width = img.get_width(), height = img.get_height();
    if (width * height > 60e6) throw new Error('too many pixels');
    const out = await new Promise((ok, no) => img.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, d => d ? ok(d) : no(new Error('decode'))));
    postMessage({ data: out.data, width, height }, [out.data.buffer]);
  } catch (x) { postMessage({ error: String(x && x.message || x) }); }
};
