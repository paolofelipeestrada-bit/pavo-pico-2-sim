# Pavo Pico II Sim

Simulador FPV calibrado pela física do **BetaFPV Pavo Pico II** com:

* bateria **LAVA II 2S 580 mAh** (LiHV; também 680 mAh e LAVA 550);
* **DJI O4 Air Unit** (também O4 Wide e O4 Pro), com imagem em olho de peixe no FOV real;
* **DJI FPV Remote Controller 3** ligado por USB;
* controladora que imita o **Betaflight 4.5**, já configurada com o **dump de fábrica do Pico II O4**: PIDs "DJI O4" e "O4 Pro", idle de 11,5 %, limite de throttle, modos AUX e turtle mode. Você pode importar outro `diff all` na aba Betaflight.

A pesquisa, as equações e as fontes estão em **[docs/FISICA.md](docs/FISICA.md)**.

## Como rodar

Você precisa do [Node.js](https://nodejs.org) 18 ou mais novo. Não há dependências para
instalar, porque o Three.js já vem em `vendor/`.

```bash
npm start
```

Depois abra **http://localhost:8080** no Chrome ou no Edge (os dois têm o melhor suporte a
joystick).

## Ligando o DJI FPV Remote Controller 3

1. Ligue o RC3 e conecte ao PC com um cabo **USB-C de dados**. Alguns cabos só de carga não
   são reconhecidos.
2. Mexa um stick para o navegador detectar o controle.
3. Abra **⚙ Config → Controle → Iniciar calibração** e siga os passos: centro, throttle,
   yaw, pitch, roll, extremos e as chaves **AUX1 a AUX4**, na mesma numeração da aba Receiver
   do Betaflight. No dump de fábrica:
   * **AUX1** escolhe o modo: baixo = ANGLE, meio = HORIZON, alto = ACRO;
   * **AUX2** em baixo liga o turtle;
   * **AUX4** em alto arma.
4. Para armar, deixe o throttle no mínimo e ligue a chave de ARM.

**Atenção:** o perfil de rates 1 do dump de fábrica limita o throttle a **60 % (SCALE)**. Com
ele, o drone paira com ~53 % do stick e tem só 2,3:1 de empuxo/peso. Para potência total,
escolha o perfil de rates 2 em **⚙ Config → Betaflight**, no simulador e no drone real.

### O RC3 não aparece?

Abra **⚙ Config → Controle → Conectar RC3 direto (USB/WebHID)**. Esse botão lê o RC3 direto
pela USB (VID `2ca3`, PID `1021`) e funciona no Chrome e no Edge. É o caminho para quando o
navegador não mostra o controle como joystick, o que é comum no macOS. A mesma aba tem um
diagnóstico ao vivo e um checklist com o que já resolveu para outros pilotos:

* ligar o RC3 **antes** de plugar o cabo;
* usar cabo de dados;
* plugar direto no PC;
* clicar na página e mexer um stick;
* no Windows, conferir em `joy.cpl`.

O throttle do RC3 tem mola central de fábrica. Para sentir como um rádio FPV tradicional,
ajuste a mola ou o atrito do throttle, como mostra o manual. O simulador funciona dos dois
jeitos.

Os Goggles N3 não recebem vídeo do PC, então o simulador roda na tela do computador, em
16:9 como nos óculos.

## Controles de teclado (alternativa)

| Tecla | Ação |
|---|---|
| Espaço | armar / desarmar |
| W / S | throttle (X corta) |
| Setas | pitch / roll |
| A / D | yaw |
| 1 / 2 / 3 | ACRO / HORIZON / ANGLE |
| F | crash flip / turtle (ligue antes de armar) |
| R | reset (bateria nova) |
| C | câmera: FPV → perseguição → visão de fora (LOS) |
| T | gráfico estilo blackbox (setpoint × giroscópio, motores) |
| G | voltar a usar o controle |

## O que é simulado

* **Motores 1102 14000KV**: back-EMF, resistência, inércia do rotor e frenagem ativa do ESC.
* **Hélices GF 45mm 3 pás dutadas**: o empuxo cai com a velocidade, há anel de vórtice
  (prop wash) com turbulência e efeito solo.
* **Bateria LiHV**: curva OCV, queda de tensão sob carga, recuperação, mAh consumidos,
  avisos de LOW BATTERY e LAND NOW.
* **Corpo rígido 6-DOF**: inércia calculada peça por peça, efeito giroscópico das hélices,
  reação de torque no yaw, arrasto anisotrópico, vento com rajadas e colisões com atrito.
* **Betaflight**: rates Actual e Betaflight, PID com as escalas reais do firmware, filtros
  de giroscópio e de D-term, feedforward, iterm_relax, TPA, D-min, airmode e modos
  ACRO / HORIZON / ANGLE.
* **Vídeo O4**: FOV real, uptilt ajustável e latência configurável.
* **OSD** no estilo Betaflight/DJI: tensão, corrente, mAh, tempo, throttle, velocidade,
  altura e distância.

## Números do modelo × dados reais

`npm run report` gera esta tabela:

| | Simulador | Oficial / reviews |
|---|---|---|
| Peso em voo | 82,9 g | 53,7 + 29,2 g |
| Empuxo/peso (sem bateria) | 6,8:1 | 6,35:1 |
| Hover, LAVA II 580 | 8:16 | 7:40 |
| Hover, LAVA II 680 | 9:09 | 9:00 |
| Velocidade máxima | ~70 km/h | 60 a 80 km/h (classe) |

## Testes

```bash
npm test
```

São 17 testes:

* **Física:** massa, empuxo, pairado, autonomia, nivelamento em ANGLE, resposta do PID,
  queda e colisão, arming, rates e bateria.
* **Betaflight:** leitura do dump, perfis, limite de throttle, modos AUX, airmode e turtle
  mode.

## Estrutura

```
index.html            interface + OSD
src/sim/              física pura (roda no navegador e no Node)
  params.js           especificações e parâmetros calibrados
  rotor.js            motor + ESC + hélice dutada + prop wash
  battery.js          bateria LiHV
  quad.js             corpo rígido, arrasto, vento, colisões
  fc.js               controladora estilo Betaflight
  bfdump.js           leitor de dump/diff da CLI do Betaflight
  presets.js          gerado a partir de presets/*.txt (npm run presets)
  world.js            cenário (gates, bando, árvores) e colisão
  simulator.js        loop de 4 kHz
src/app/              renderização (Three.js), câmera olho de peixe, controle, painel
tools/                servidor local, calibração e relatório
docs/FISICA.md        pesquisa completa
presets/              dumps do Betaflight (fábrica do Pico II O4)
```
