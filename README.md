# Pedalboard Digital

Pedaleira de efeitos para guitarra que roda no navegador do notebook. O som da guitarra entra pela
pedaleira M-VAVE Black Box (USB-C), passa pelos efeitos montados na tela e sai no fone ou na caixa.

## Efeitos disponíveis

| Pedal | O que faz | Controles |
|---|---|---|
| Noise Gate | Corta o chiado quando você não está tocando | Threshold, Release |
| Compressor | Iguala o volume e dá sustain | Sustain, Ratio, Attack, Release, Level |
| Drive | Overdrive, distorção ou fuzz | Tipo, Drive, Tone, Level |
| Amp EQ | Equalização estilo amplificador | Bass, Middle, Treble, Presence, Volume |
| Cabinet | Simula a caixa do amplificador (essencial com distorção) | Tamanho, Brilho |
| Chorus | Dobra o som com leve desafinação | Rate, Depth, Mix |
| Flanger | Efeito "avião a jato" | Rate, Depth, Feedback, Mix |
| Phaser | Varredura de fase | Rate, Depth, Feedback |
| Tremolo | Variação de volume ritmada | Onda, Rate, Depth |
| Delay | Eco | Time, Feedback, Tone, Mix |
| Reverb | Ambiência de sala | Decay, Damping, Pre-delay, Mix |

Você pode adicionar quantos pedais quiser, repetir efeitos, mudar a ordem, ligar/desligar,
salvar presets e exportar tudo num arquivo `.json`. Também tem **afinador** e **gravação**.

## Como usar

1. Ligue a Black Box no notebook pelo **cabo USB-C** (use um cabo de dados, não só de carga).
2. Abra o app:
   - **Windows:** dois cliques em `iniciar.bat` (precisa do [Python](https://www.python.org/downloads/) instalado).
   - **Linux/macOS:** `./iniciar.sh`
3. No navegador (**Chrome ou Edge**), clique em **Ligar áudio** e permita o microfone.
4. Em **Entrada**, escolha a Black Box. Em **Saída**, escolha seu fone.
5. Toque e ajuste o **Ganho de entrada** até o medidor ficar no verde/amarelo, sem acender o CLIP.

> O app precisa ser aberto por `http://localhost` (é o que o script faz). Abrindo o `index.html`
> direto, o navegador pode bloquear o acesso ao áudio.

### Dicas importantes

- **Use fone de ouvido.** Com caixa de som do notebook e a entrada aberta, pode dar microfonia.
- **Desligue os efeitos da própria Black Box** (ou deixe só um som limpo) para ouvir só os efeitos do app.
  Ou combine: amp da Black Box + modulação e ambiência do app.
- **Escute pelo notebook, não pela saída P2 da Black Box.** A P2 provavelmente toca o som direto da
  pedaleira; o som processado sai pela placa de som do notebook.
- Se só um lado tiver som, troque o **Canal** (Esquerdo/Direito/Os dois).

### Atalhos

- `1` a `9`: liga/desliga o pedal daquela posição (funciona como footswitch)
- `T`: afinador (deixa o som mudo enquanto afina)
- Dois cliques num controle: volta ao valor padrão

## Latência (atraso entre tocar e ouvir)

O navegador não usa ASIO, então o atraso fica tipicamente entre **15 e 40 ms**, dependendo do
notebook e do sistema. O valor de saída aparece embaixo do seletor de saída. Para reduzir:

- Feche outros programas que usam áudio.
- No Windows, em Configurações de som, deixe a Black Box e o fone na mesma taxa (ex.: 48000 Hz).
- Prefira fone com fio (Bluetooth adiciona 100 ms ou mais).

## Se a Black Box não aparecer como entrada

Não foi possível confirmar se a Black Box funciona como interface de áudio USB. Se ela não aparecer
na lista de entradas:

1. Teste outro cabo USB-C (alguns só carregam).
2. Veja no manual se existe algum modo "USB Audio"/"OTG" a ser ativado.
3. Alternativa: ligue a **saída P2** da Black Box na entrada de microfone do notebook com um
   adaptador P2 TRRS (fone + microfone) e escolha essa entrada no app.

## Estrutura do código

```
index.html        interface
css/style.css     visual
js/app.js         motor de áudio, cadeia de pedais, presets, medidores, gravação
js/effects.js     todos os efeitos (Web Audio API + AudioWorklet do noise gate)
js/presets.js     presets de fábrica
js/tuner.js       detecção de nota por autocorrelação
```

Para criar um efeito novo, crie uma classe que estende `Effect` em `js/effects.js`, defina os
controles em `defineParams` e registre em `EFFECT_TYPES` e `EFFECT_LABELS`.
