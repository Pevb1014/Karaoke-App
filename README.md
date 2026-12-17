# Canto en vivo

App web (PWA) que muestra la letra de una canción y la va avanzando sola mientras la banda toca o la persona canta. Pensada para usar en vivo, en el celular o el computador, **sin Internet** y sin servicios de pago.

## Cómo se usa

1. **Canción y ajustes → Audio de la canción**: carga el MP3 de la misma versión que van a tocar. La app:
   - lee el título y el artista de las etiquetas del archivo;
   - crea una huella musical (~190 bytes por segundo) para seguir a la banda;
   - guarda el audio en el dispositivo (opcional);
   - busca en [LRCLIB](https://lrclib.net) la letra con el tiempo de cada verso, comprobando que la duración coincida.
   - ¿No tienes el archivo? **Grabar con el micrófono**: pon la canción en otro aparato (YouTube, Spotify, radio) o grábala en el ensayo; mientras graba puedes marcar cada verso con la tecla M.
2. **Buscar letra** muestra las versiones encontradas en LRCLIB (con su duración y primer verso) para elegir la correcta.
3. Si LRCLIB no tiene la canción: escribe la letra (un verso por línea) y, en **Tiempos de los versos**, reproduce el audio y pulsa **Marcar** (o la tecla M) al comenzar cada verso.
4. Pulsa **🎤 Escuchar**. La app no reproduce nada: sigue lo que capta el micrófono (la banda, quien canta o ambos). La barrita junto al número de verso muestra el nivel del micrófono.

Para armar un repertorio: **Repertorio → Agregar MP3…** acepta varios archivos a la vez. Con «Pasar sola a la siguiente canción», al terminar una canción carga la siguiente y sigue escuchando.

## Formas de seguir la letra

| Modo | Internet | Reacción | Notas |
|---|---|---|---|
| **🎤 Escuchar instrumentos y voz** (recomendado) | No | ~0,3 s | Compara la armonía que capta el micrófono con la huella del audio de referencia. Sigue a la banda aunque acelere o frene dentro de la canción (probado de 0,8× a 1,2×), toque en otro tono, pare, repita o salte partes. |
| ▶ Ensayo con audio | No | Inmediata | No usa el micrófono: reproduce el audio guardado y la letra va con él. Solo para ensayar. |
| Voz · navegador | Sí | ~0,5–1 s | Web Speech API (Chrome envía el audio a Google). Mejor sin música fuerte. |
| Voz · Whisper local | Solo la 1.ª vez (~40 MB) | 1–2 s | Corre en el dispositivo. |
| Voz · fonético | Solo la 1.ª vez (~320 MB) | 1–2 s | Experimental, mejor en computador. |

El avance manual siempre funciona: flechas, Re Pág / Av Pág (pedales Bluetooth) o los botones. Ctrl + flechas cambia de canción.

## Cómo funciona el seguimiento musical

`js/music-engine.js`, sin dependencias:

- Cada 128 ms se calcula un vector de 24 valores: las 12 notas (cromagrama) de todo el espectro y de los graves, con compresión logarítmica y sin el componente plano (ruido).
- Un modelo oculto de Markov recorre **toda** la grabación de referencia: en cada cuadro la posición se queda, avanza 1 o 2 cuadros (tempo de 0× a 2×) o salta a cualquier punto con probabilidad muy baja. Así sigue de forma continua y también encuentra a la banda si repite un coro o se salta una parte.
- Se ejecutan 12 modelos en paralelo, uno por transposición, y se elige el tono que mejor explica lo escuchado.
- Si no hay contenido armónico claro (silencio, aplausos, voz hablada), la posición se mantiene.
- `VerseCursor` convierte la posición en el verso a mostrar: lo adelanta un poco (configurable) para que se alcance a leer, avanza al instante y pide confirmación para los saltos grandes.

Costo: ~0,5 ms por cuadro en un computador.

## Estructura

```
Canto-voz.html        página (solo estructura)
css/app.css           estilos
js/app.js             interfaz: canciones, repertorios, ajustes
js/modes.js           modos de seguimiento (micrófono: música o voz; ensayo con audio)
js/music-engine.js    huella musical y seguidor (sin dependencias)
js/capture.js         micrófono a 16 kHz con AudioWorklet
js/capture-worklet.js procesador de audio (filtro + remuestreo)
js/store.js           IndexedDB: canciones, audios, ajustes
js/lrclib.js          letras con tiempos (LRCLIB)
js/id3.js             título y artista del MP3
js/text-match.js      coincidencia de texto reconocido con los versos
js/phones.js          coincidencia fonética
js/migrate.js         importa los datos de la versión anterior
asr-worker.js         Whisper / fonético en un worker (?mode=whisper|phones)
sw.js                 funcionamiento sin Internet
tests/                pruebas del motor musical con canciones sintéticas
```

## Pruebas

```bash
npm test
```

Generan canciones sintéticas (acordes, bajo, voz y ruido) y versiones «en vivo» con otro tempo, otro tono, pausas y saltos, y miden cuánto tarda en engancharse y cuánto tiempo mostraría un verso equivocado.

## Publicación

Es un sitio estático: GitHub Pages sirve la rama `main`. Al cambiar la lista de archivos, actualiza `FILES` y `VERSION` en `sw.js`.
