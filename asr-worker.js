// Reconocimiento de voz local (sin enviar audio a Internet). Un solo worker
// para los dos modelos: asr-worker.js?mode=whisper | ?mode=phones.
// Los modelos se descargan una vez y quedan guardados para usar sin red.
const MODE = new URL(self.location.href).searchParams.get('mode') === 'phones' ? 'phones' : 'whisper';
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const PHONE_MODEL = 'onnx-community/wav2vec2-lv-60-espeak-cv-ft-ONNX';
const WHISPER_MODEL = 'onnx-community/whisper-tiny';

let queue = Promise.resolve();

(async () => {
  try {
    const { pipeline, env, AutoModelForCTC, AutoFeatureExtractor } = await import(LIB);
    env.allowLocalModels = false; env.useBrowserCache = true;
    env.backends.onnx.wasm.numThreads = Math.min(4, self.crossOriginIsolated ? (navigator.hardwareConcurrency || 1) : 1);
    const progress_callback = p => { if (p.status === 'progress' && p.total) postMessage({ loading: p.file.split('/').pop() + ' ' + Math.round(p.progress) + '%' }); };
    let model;
    if (MODE === 'phones') {
      const response = await fetch('https://huggingface.co/' + PHONE_MODEL + '/resolve/main/vocab.json');
      if (!response.ok) throw Error('Vocabulario fonético no disponible (' + response.status + ')');
      const vocab = await response.json(), labels = Object.fromEntries(Object.entries(vocab).map(([k, v]) => [v, k]));
      const extractor = await AutoFeatureExtractor.from_pretrained(PHONE_MODEL);
      const acoustic = await AutoModelForCTC.from_pretrained(PHONE_MODEL, { device: 'wasm', dtype: 'q8', progress_callback });
      model = async audio => {
        const { logits } = await acoustic(await extractor(audio));
        const width = logits.dims[logits.dims.length - 1], values = logits.data, phones = [];
        let prev = -1;
        for (let t = 0; t < values.length; t += width) {
          let id = 0;
          for (let j = 1; j < width; j++) if (values[t + j] > values[t + id]) id = j;
          if (id !== prev && id !== 0 && labels[id] && !labels[id].startsWith('<')) phones.push(labels[id]);
          prev = id;
        }
        logits.dispose?.();
        return { text: phones.join(' ') };
      };
    } else {
      const asr = await pipeline('automatic-speech-recognition', WHISPER_MODEL, { device: 'wasm', dtype: 'q8', progress_callback });
      model = (audio, language) => asr(audio, { language, task: 'transcribe', max_new_tokens: 32 });
    }
    self.onmessage = ({ data }) => {
      // Una petición a la vez; el hilo principal ya descarta si está ocupado.
      queue = queue.then(async () => {
        try { const out = await model(data.audio, data.language); postMessage({ id: data.id, text: String(out.text || '').trim() }); }
        catch (e) { postMessage({ id: data.id, error: e.message }); }
      });
    };
    postMessage({ loading: 'Comprobando el modelo…' });
    await model(new Float32Array(16000), 'es');
    postMessage({ ready: true });
  } catch (e) { postMessage({ fatal: e.message || String(e) }); }
})();
