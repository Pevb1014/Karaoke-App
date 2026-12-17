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
3. Si LRCLIB no tiene los tiempos: en **Tiempos de los versos** pulsa **✨ Sacar tiempos del audio**. La app escucha el MP3, ubica cada verso y revisa la letra (ver abajo). Si no hay letra, escribe un borrador con lo que entendió, ya con tiempos. También se pueden marcar a mano: reproduce el audio y pulsa **Marcar** (o la tecla M) al comenzar cada verso.
4. Pulsa **🎤 Escuchar**. La app no reproduce nada: sigue lo que capta el micrófono (la banda, quien canta o ambos). La barrita junto al número de verso muestra el nivel del micrófono.

Para armar un repertorio: **Repertorio → Agregar MP3…** acepta varios archivos a la vez. Con «Pasar sola a la siguiente canción», al terminar una canción carga la siguiente y sigue escuchando.

## Usar sin Internet

En **Canción y ajustes → Usar sin Internet** hay una lista que revisa qué está guardado en el dispositivo, y el botón **Dejar todo listo sin Internet** completa lo que falte:

1. **App guardada**: basta abrirla una vez con Internet (el service worker guarda todos sus archivos).
2. **Instalada como app**: Android/computador: menú del navegador → «Instalar app». iPhone: Compartir → «Agregar a inicio». En iPhone es importante: sin instalar, Safari puede borrar lo guardado tras 7 días sin abrir la app.
3. **Datos protegidos**: pide al navegador no borrar los datos si falta espacio.
4. **Canciones listas**: cada canción necesita su huella (MP3 cargado) y tiempos. Lo que no esté, se prepara con Internet antes del concierto.
5. **Modelo para sacar tiempos** (76 MB): se descarga una vez.

Sin Internet funcionan: abrir la app, canciones y repertorios, 🎤 Escuchar instrumentos y voz, el ensayo, sacar tiempos del audio y Whisper (ya descargados). Necesitan Internet: buscar letras en LRCLIB, la voz del navegador y la primera descarga de cada modelo.

## Si el celular se bloquea

- **Escuchando en vivo**: la pantalla se mantiene encendida mientras se escucha. Si aun así se bloquea, el sistema corta el micrófono; al volver, la escucha se reanuda sola en el verso donde iba.
- **Sacando tiempos**: la pantalla se mantiene encendida durante el proceso; cada tramo de 30 s se guarda en el dispositivo. Si el proceso se congela, la red se corta a mitad de la descarga del modelo o la página se recarga, continúa donde iba en lugar de fallar.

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
- Mientras duda (buscando la posición, tras una pausa o un salto), la pantalla muestra dos versos más y enmarca el que cree actual, para que nadie se quede sin letra mientras se reacomoda.

Costo: ~0,5 ms por cuadro en un computador.

## Sacar los tiempos del audio (y revisar la letra)

`js/align.js` y `asr-worker.js?mode=align`, todo en el dispositivo:

1. **Whisper** (whisper-base con tiempos por palabra, 76 MB, se descarga una vez) transcribe el MP3 en ventanas de 30 s. Las zonas donde falla (responde solo «[Música]» o entra en bucle repitiendo una frase) se vuelven a escuchar en trozos de 12 s.
2. **Alineación forzada**: las palabras oídas se emparejan con la letra conocida (Needleman-Wunsch con parecido fonético del español: «hay»=«ay», «v»=«b», «z»=«s»…). Basta con que se entiendan algunas palabras de cada verso; los que no se oyen se ubican según el ritmo de la canción.
3. **Revisión de la letra**: cuántas palabras coinciden, qué versos no se oyeron (¿no se cantan en esta versión?), cuáles quedaron dudosos, si la letra no es de esta canción, y qué partes se cantan sin estar escritas (p. ej. el coro repetido), con un botón para agregarlas.
4. Si el resultado queda dudoso, ofrece el **modelo preciso** (whisper-small, 250 MB, ~2× más lento).

Medido con 20 canciones reales en español de [JamendoLyrics](https://github.com/f90/jamendolyrics) (881 versos anotados a mano):

| Modelo | Versos a ≤ 0,5 s | a ≤ 1 s | Mediana |
|---|---|---|---|
| base (76 MB) | 66 % | 73 % | 0,23 s |
| small (250 MB), en las 6 más difíciles | 72 % (con base: 44 %) | 78 % (con base: 51 %) | 0,22 s |

Los versos que el reporte marca como «claros» aciertan a ≤ 1 s el 95 % de las veces; los errores grandes están en los que marca «no se oyeron». En un computador de 4 núcleos, 80 s de audio tardan ~16 s en el navegador. Se ejecuta una sola vez por canción, en un worker aparte, y se cancela si empiezas a escuchar en vivo: no compite con el seguimiento.

**Varios núcleos**: GitHub Pages no permite las cabeceras de aislamiento (COOP/COEP) que habilitan la memoria compartida; las agrega el service worker. Así el reconocimiento usa todos los núcleos (1,9× más rápido con 4).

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
js/align.js           tiempos de los versos desde el audio + revisión de la letra
asr-worker.js         Whisper / fonético / alineación en un worker (nombre: whisper|phones|align|align-precise)
sw.js                 funcionamiento sin Internet
tests/                pruebas: motor musical (canciones sintéticas) y alineación (transcripción real de Whisper)
```

## Pruebas

```bash
npm test
```

Generan canciones sintéticas (acordes, bajo, voz y ruido) y versiones «en vivo» con otro tempo, otro tono, pausas y saltos, y miden cuánto tarda en engancharse y cuánto tiempo mostraría un verso equivocado.

## Publicación

Es un sitio estático: GitHub Pages sirve la rama `main`. Al cambiar la lista de archivos, actualiza `FILES` y `VERSION` en `sw.js`.
