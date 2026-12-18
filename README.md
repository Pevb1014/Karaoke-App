# Canto en vivo

App web (PWA) que muestra la letra de una canción y la va avanzando sola mientras la banda toca o la persona canta. Pensada para usar en vivo, en el celular o el computador, **sin Internet** y sin servicios de pago.

## Cómo se usa

La app tiene 4 secciones (barra abajo en el celular de pie; a un costado en el celular acostado, la tableta o el computador):

| Sección | Para qué |
|---|---|
| **🎤 Inicio** | Cantar: elegir el repertorio, ‹ › para cambiar de canción, la letra, **🎤 Escuchar**, ← → y, si la canción tiene pista sin voz, **▶ Pista**. |
| **🎵 Biblioteca** | Qué se canta: la lista de canciones (con marcas de lo que falta: ⚠ sin audio, ⚠ sin tiempos…), nueva canción, agregar varios MP3, buscar en internet. Cada canción tiene su ficha: **1 · Letra**, **2 · Audios** (original y pista sin voz), **3 · Tiempos**, **4 · Ensayar**. |
| **📋 Repertorios** | En qué orden: crear, ordenar (↑ ↓), agregar canciones de la biblioteca, **🎤 Cantar este repertorio**, PowerPoint y compartir. |
| **⚙️ Configuración** | Cómo funciona la app: seguimiento, pantalla, descargas y uso sin Internet, respaldo de todo, avanzado (seguir solo la voz, pruebas) y ayuda. |

Pasos para una canción:

1. **Biblioteca → Agregar MP3** (o en la ficha, **2 · Audios → Grabación original**): el MP3 de la misma versión que van a tocar. La app:
   - lee el título y el artista de las etiquetas del archivo;
   - crea una huella musical (~190 bytes por segundo) para seguir a la banda;
   - guarda el audio en el dispositivo (opcional, en Configuración);
   - busca en [LRCLIB](https://lrclib.net) la letra con el tiempo de cada verso, comprobando que la duración coincida.
   - ¿No tienes el archivo? **Grabar con el micrófono**: pon la canción en otro aparato o grábala en el ensayo; mientras graba puedes marcar cada verso con la tecla M.
2. **1 · Letra → Buscar letra en internet** muestra las versiones encontradas en LRCLIB (con su duración y primer verso) para elegir la correcta.
3. Si faltan los tiempos: **3 · Tiempos → ✨ Sacar tiempos del audio**. La app escucha el MP3, ubica cada verso y revisa la letra (ver abajo). Si no hay letra, escribe un borrador con lo que entendió, ya con tiempos. También se pueden marcar a mano.
4. En **Inicio** pulsa **🎤 Escuchar**. La app no reproduce nada: sigue lo que capta el micrófono (instrumentos solos, voz con instrumentos, pausas, cortes, cambios de volumen). La barrita junto al número de verso muestra el nivel del micrófono.

**Pista sin voz (opcional)**: en **2 · Audios → Pista sin voz** se carga la pista de karaoke. La app la empareja con la grabación original comparando los acordes (aunque dure distinto, empiece antes o después o esté en otro tono), así que los tiempos de los versos sirven igual. En Inicio aparece **▶ Pista**: la reproduce y la letra la sigue sola, para cantar sin banda.

Entre canciones se pasa **con botón**: al final de cada una aparece **Siguiente canción: …** (también › arriba, Ctrl + →, o un pedal). «Pasar sola a la siguiente canción» (Configuración → Seguimiento) está apagado por defecto.

## Plan B: PowerPoint

**Repertorios → PowerPoint (plan B)** descarga un `.pptx` con todo el repertorio, en orden:

- A elegir: **la estrofa completa** (hasta 4 renglones, el que se canta resaltado en blanco y los ya cantados apagados) o **un renglón grande** con el siguiente más pequeño.
- O **estática**: varias estrofas completas por diapositiva (hasta 8 renglones, normalmente 2 estrofas), sin tiempos ni resaltado, para pasarlas con el control, el teclado o un toque. Abajo avisa cómo empieza la siguiente diapositiva. Las estrofas se arman con los tiempos (una pausa o un instrumental largo empieza estrofa nueva); sin tiempos, de a 4 renglones.
- Con 2 o más canciones, la primera diapositiva es un **índice**: tocar una canción salta a su portada (sirve si la banda cambia el orden). Cada diapositiva tiene un botón **☰ Canciones** para volver al índice en cualquier momento.
- Cada canción empieza con una portada con el botón **► Empezar** (pulsarlo cuando arranca la banda). Tocar en otro lado no avanza, para no pasarla sin querer; el teclado (→, Av Pág) y los controles remotos sí.
- Si la canción tiene tiempos de versos, los versos **pasan solos** al ritmo de la grabación; un clic (o un control remoto) adelanta y ← retrocede.
- El último verso de cada canción espera un clic: no pasa sola a la siguiente canción.
- Las canciones sin tiempos avanzan solo con clic.

PowerPoint no escucha: sigue el tempo de la grabación. Si la banda va más rápido o más lento, alguien corrige con el clic. Se genera en el dispositivo, sin Internet. Probado con LibreOffice; Google Slides no respeta los tiempos automáticos (allí solo avanza con clic).

## Usar sin Internet

En **Configuración → Descargas y uso sin Internet** hay una lista que revisa qué está guardado en el dispositivo, y el botón **Dejar todo listo sin Internet** completa lo que falte:

1. **App guardada**: basta abrirla una vez con Internet (el service worker guarda todos sus archivos).
2. **Instalada como app**: Android/computador: menú del navegador → «Instalar app». iPhone: Compartir → «Agregar a inicio». En iPhone es importante: sin instalar, Safari puede borrar lo guardado tras 7 días sin abrir la app.
3. **Datos protegidos**: pide al navegador no borrar los datos si falta espacio.
4. **Canciones listas**: cada canción necesita su huella (MP3 cargado) y tiempos. Lo que no esté, se prepara con Internet antes del concierto.
5. **Modelo para sacar tiempos** (76 MB): se descarga una vez.

Sin Internet funcionan: abrir la app, canciones y repertorios, 🎤 Escuchar, la pista sin voz, el ensayo, sacar tiempos del audio y Whisper (ya descargados). Necesitan Internet: buscar letras en LRCLIB, la voz del navegador y la primera descarga de cada modelo.

## Si el celular se bloquea

- **Escuchando en vivo**: la pantalla se mantiene encendida mientras se escucha. Si aun así se bloquea, el sistema corta el micrófono; al volver, la escucha se reanuda sola en el verso donde iba.
- **Sacando tiempos**: la pantalla se mantiene encendida durante el proceso; cada tramo de 30 s se guarda en el dispositivo. Si el proceso se congela, la red se corta a mitad de la descarga del modelo o la página se recarga, continúa donde iba en lugar de fallar.

## Formas de seguir la letra

En Inicio hay un solo modo, el que se adapta (escuchar la música). Los modos de solo voz quedan en Configuración → Avanzado.


| Modo | Internet | Reacción | Notas |
|---|---|---|---|
| **🎤 Escuchar instrumentos y voz** (recomendado) | No | ~0,3 s | Compara la armonía que capta el micrófono con la huella del audio de referencia. Por defecto **en orden**: la letra avanza verso por verso al ritmo de la banda (acelere, frene, pare o toque en otro tono) y, si la banda repite o se salta una parte, se reubica sola en ~3 s. Opción **libre**: busca siempre en toda la canción. Si la letra se desfasa, toca el verso donde van. |
| ▶ Pista sin voz | No | Inmediata | Botón en Inicio si la canción tiene pista: la reproduce y la letra va con ella (para cantar sin banda). |
| Voz · navegador | Sí | ~0,5–1 s | Web Speech API (Chrome envía el audio a Google). Mejor sin música fuerte. |
| Voz · Whisper local | Solo la 1.ª vez (~40 MB) | 1–2 s | Corre en el dispositivo. |
| Voz · fonético | Solo la 1.ª vez (~320 MB) | 1–2 s | Experimental, mejor en computador. |

El avance manual siempre funciona: flechas, Re Pág / Av Pág (pedales Bluetooth) o los botones. Ctrl + flechas cambia de canción.

## Cómo funciona el seguimiento musical

`js/music-engine.js`, sin dependencias:

- Cada 128 ms se calcula un vector de 24 valores: las 12 notas (cromagrama) de todo el espectro y de los graves, con compresión logarítmica y sin el componente plano (ruido).
- **En orden** (`SeqFollower`, por defecto): un modelo oculto de Markov que solo mira una ventana cercana a donde va (3 s atrás, 5 s adelante). En cada cuadro la posición se queda o avanza 1 o 2 cuadros (tempo de 0× a 2×), así un coro idéntico más adelante no lo confunde. Si la armonía no es clara sigue avanzando a ritmo (como un karaoke) en vez de congelarse; si pasan ~2,5 s sin música, entiende que la banda paró y vuelve al punto donde paró. No arranca hasta oír ~1 s de música. `SeqCursor` muestra los versos en orden, de a uno.
- **Vigilante de saltos** (dentro de `SeqFollower`): en cada cuadro compara lo que suena con **toda** la canción (solo en el tono ya detectado) y acumula qué tramos vienen coincidiendo de forma sostenida, con tempo libre. Si un tramo lejano gana con claridad al cercano, arranca un segundo seguidor ahí y lo pone a competir con el actual durante ~3 s; solo si explica mejor lo que se oye, la letra salta (atrás o adelante). Si hay tramos «gemelos» que suenan igual, prefiere el más cercano. Así sigue repeticiones, saltos y pausas que no se notaron (por ejemplo, cuando el celular sube solo el volumen del micrófono), sin los saltos en falso del modo libre.
- **Tocar para corregir**: tocar un verso visible lleva la letra ahí; el seguimiento continúa desde ese punto sin olvidar el tono ni el volumen.
- **Libre** (`Follower`): el mismo modelo sobre **toda** la grabación, con una probabilidad muy baja de saltar a cualquier punto: encuentra a la banda si repite o se salta una parte, pero en canciones con secciones que suenan igual (vallenato, coros repetidos) puede saltar a la copia equivocada. Para reducirlo: entre picos casi igual de probables se queda con el más cercano, confirma los saltos lejanos durante ~1 s y, si dos versos tienen la misma letra, muestra la copia más cercana.
- Se ejecutan 12 modelos en paralelo, uno por transposición, y se elige el tono que mejor explica lo escuchado (memoria larga: la banda no suele cambiar de tono).
- `VerseCursor` (modo libre) adelanta un poco el verso (configurable), avanza al instante y pide confirmación para los saltos grandes; mientras duda, la pantalla muestra dos versos más.

Medido con canciones reales tocadas «en vivo» de forma simulada (eco de sala, filtro de micrófono de celular, ruido de gente durante las pausas al 30 % del volumen de la música). Porcentaje del tiempo con el verso correcto en pantalla, modo en orden:

| Caso | 8 vallenatos del repertorio | 20 canciones en español (JamendoLyrics) | Antes |
|---|---|---|---|
| Igual que la grabación | 99,6 % | 98,9 % | 42 % |
| Tempo que cambia cada 20 s (0,88×–1,12×) | 98,4 % | 99,4 % | 44 % |
| La banda para 8 s a mitad | 99,6 % | 99,1 % | — |
| Arrancan 10 s después de pulsar Escuchar | 99,6 % | 95,0 % | — |
| Le bajan el volumen 10 s (al 15 %) y lo suben | 99,6 % | 90,8 % | 55 % |
| Lo silencian 10 s (la música sigue) y lo suben | 95,9 %¹ | 86,3 % | 55 % |
| Otro tono (+2 semitonos) y tempo variable | 98,6 % | 86,3 % | 29 % |
| Repiten 4 versos (sin corregir) | 95,0 % (antes 59 %) | 86,1 % (antes 65 %) | 42 % |
| Se saltan 4 versos (sin corregir) | 94,9 % (antes 40 %) | 80,2 % (antes 49 %) | 42 % |
| Se saltan 4 versos en otro tono (+2) | 91,2 % (antes 41 %) | — | — |
| Paran 4 s / 7 s y el celular sube solo el micrófono | 96,4 % / 96,6 % (antes 89,5 % / 81,1 %) | — | — |

¹ Durante los 10 s sin sonido la letra se queda quieta (se toma como pausa); al volver el sonido salta a donde va la canción en ~1 s.

Las pausas se reconocen por dos señales juntas: no hay armonía **y** baja el volumen frente al de la música (así una intro de percusión o un saludo hablado no se toman por pausa). Al confirmarse (~2,5 s) la letra vuelve al punto donde paró la música y espera; retoma con ~0,3 s de música. Si la música suena bajita pero con acordes claros, no cuenta como pausa y se sigue normal. Al retomar, durante ~3 s busca hasta 30 s más adelante, por si la música siguió sonando mientras parecía parada (bajaron el volumen, se tapó el micrófono).

Costo: ~0,1 ms por cuadro en orden y ~0,5 ms en libre, en un computador.

### Voz cuando no hay música (a capela)

Si el modelo de «Sacar tiempos» ya está descargado (Configuración → Sin Internet), el modo de Inicio también escucha la voz, sin descargar nada más ni usar Internet (`js/voice-assist.js`):

- Solo pide reconocimiento cuando hace falta: hay sonido pero la música no encaja (a capela, solo voz), está en pausa o acaba de retomar. Con la banda sonando bien no gasta nada.
- Reconoce los últimos ~3,5 s con Whisper base en el dispositivo y busca esas palabras en los versos cercanos (1 atrás, 4–6 adelante) con una alineación que tolera errores de reconocimiento. Retroceder o saltar más de un verso exige más palabras coincidentes, para no saltar por una frase suelta o un saludo hablado.
- Se desactiva en Configuración → Seguimiento.

Medido con los 8 vallenatos, voz separada de los MP3 (prueba local, no incluida en la app) con eco y ruido:

| Caso | Solo música | Música + voz |
|---|---|---|
| A capela toda la canción | 76,6 % | 89,4 % |
| La banda corta y sigue la voz sola | 93,6 % | 98,7 % |
| Arranca la voz sola y luego entra la banda | 99,7 % | 99,4 % |
| Banda completa | 100 % | 100 % (0 pedidos de voz) |

Ojo: la voz separada conserva algo del acordeón, así que estos números son optimistas. En el navegador cada reconocimiento tarda ~1,2–1,6 s en un computador de 4 núcleos; en celular puede tardar más (no medido). Lo hablado que no está en la letra (saludos, dedicatorias) se ignora.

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
js/app.js             interfaz: secciones Inicio, Biblioteca, Repertorios y Configuración
js/modes.js           modos de seguimiento (micrófono: música o voz; pista o grabación)
js/pista.js           empareja la pista sin voz con la original (DTW sobre la huella)
js/voice-assist.js    cuándo escuchar la voz y en qué verso va lo cantado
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
js/pptx.js            exportar el repertorio a PowerPoint (OOXML + ZIP propios)
asr-worker.js         Whisper / fonético / alineación en un worker (nombre: whisper|phones|align|align-precise|listen)
sw.js                 funcionamiento sin Internet
tests/                pruebas: motor musical (canciones sintéticas), alineación (transcripción real de Whisper), pista sin voz, voz a capela y PowerPoint
```

## Pruebas

```bash
npm test
```

Generan canciones sintéticas (acordes, bajo, voz y ruido) y versiones «en vivo» con otro tempo, otro tono, pausas y saltos, y miden cuánto tarda en engancharse y cuánto tiempo mostraría un verso equivocado.

## Publicación

Es un sitio estático: GitHub Pages sirve la rama `main`. Al cambiar la lista de archivos, actualiza `FILES` y `VERSION` en `sw.js`.
