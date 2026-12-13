# Física do BetaFPV Pavo Pico II: pesquisa e modelo

Este documento junta o que se sabe publicamente sobre o **Pavo Pico II** (versão O4) com a
bateria **LAVA II 2S 580 mAh**, a **DJI O4 Air Unit**, os **Goggles N3** e o **FPV Remote
Controller 3**. Também explica como cada número entrou no simulador. Quando um dado não é
publicado, isso está marcado como **estimado**, junto com o método da estimativa.

---

## 1. Especificações levantadas

| Item | Valor | Fonte |
|---|---|---|
| Distância entre eixos (wheelbase) | 80 mm | BetaFPV |
| Peso seco, versão O4 | 53,7 g | BetaFPV |
| Peso seco, O4 Wide / PNP | 59,0 g / 39,1 g | BetaFPV |
| Relação empuxo/peso (oficial) | 6,35:1 (O4), 6:1 (O4 Wide), 4,88:1 (O4 Pro) | BetaFPV |
| Motores | LAVA 1102 14000KV; potência máx. 84,1 W; corrente máx. 10,51 A; pico de ~130 g; >1,5 g/W | BetaFPV (página do motor) |
| Hélices | Gemfan 45 mm, 3 pás, eixo 1,5 mm | BetaFPV |
| Controladora | F4 2-3S 20A AIO (STM32F405 ou AT32F435), giroscópio ICM42688/ICM42605, BEC 9 V 2 A + 5 V 3 A | BetaFPV |
| Firmware | Betaflight, com PIDs de fábrica para O4 | BetaFPV |
| Bateria | LAVA II 2S 580 mAh, LiHV 7,6 V nominal (4,35 V/célula cheia), 95C, 29,2 g, XT30 + 18AWG | BetaFPV |
| Autonomia em pairado (até 3,4 V/célula) | 7:40 (580 mAh), 9:00 (680 mAh) | BetaFPV (página da LAVA II) |
| Autonomia "real" relatada | 4 a 5 min voando de verdade | reviews (DroneTrest, Oscar Liang, FirstQuadcopter) |
| O4 Air Unit | ~8,2 g + antena 0,75 g, sensor 1/2", FOV 117,6° | DJI |
| O4 Air Unit Pro / O4 Wide | FOV 155° / 159° | DJI / BetaFPV |

**Peso em voo (AUW) da versão O4:** 53,7 + 29,2 = **82,9 g**.

## 2. O que a relação 6,35:1 significa

6,35 × 53,7 g ≈ **341 g de empuxo total**, ou cerca de **85 g por motor**. A BetaFPV divide
pelo peso **sem bateria**. Com a bateria, a relação real fica perto de **4,1 a 4,4:1**, o
número que de fato determina o desempenho. O simulador usa **~91 g por motor** com a bateria
cheia, o que dá 6,8:1 sem bateria e 4,4:1 em voo, coerente com o "pico de 130 g" do motor em
condições mais favoráveis.

## 3. Modelo do motor e da hélice

O motor BLDC é tratado com um **modelo médio** (a indutância é desprezível nas escalas de
tempo do voo):

```
Ke = Kt = 60 / (2π·KV) = 6,82·10⁻⁴ V·s/rad      (KV = 14000)
I   = (d·Vbus − Ke·ω) / R                        R = 0,26 Ω (estimado)
J·dω/dt = Kt·I − Kt·I0 − Q_aero                  I0 = 0,3 A, J = 9·10⁻⁸ kg·m² (estimado)
```

* `d` é o duty-cycle do ESC (DShot), que começa em 5,5 % (dshot_idle_value = 550).
* Quando `d·Vbus < Ke·ω`, a corrente fica negativa, que é a **frenagem ativa** do ESC
  (PWM complementar do BLHeli_S/Bluejay). É isso que deixa um whoop parar a hélice rápido.
* A constante de tempo do motor sai em torno de 40 a 50 ms, típica de motores 1102.

### Hélice dutada

```
T = kT·ω² − (2π·kT / (D·J0T))·ω·v_ax
Q = kQ·ω² − (2π·kQ / (D·J0Q))·ω·v_ax
```

Esse é o modelo clássico `C_T(J) = C_T0·(1 − J/J0)` reescrito sem singularidade em ω = 0,
onde `v_ax` é a velocidade do ar ao longo do eixo do motor. **Subindo rápido, ou com o drone
inclinado em alta velocidade, o empuxo cai.** É isso que limita a velocidade máxima.

`kT` e `kQ` não são publicados. Eles foram **calibrados** (`tools/calibrate.mjs`) para
satisfazer duas condições ao mesmo tempo:

1. empuxo estático de ~90 g por motor com 7,8 V no ESC (bateria cheia, já com a queda de
   tensão);
2. ~6 W elétricos por motor em pairado, o valor que reproduz a autonomia oficial de 7:40 /
   9:00.

Resultado: `kT = 1,123·10⁻⁸ N/(rad/s)²`, `kQ = 5,586·10⁻¹¹ N·m/(rad/s)²`, ou seja
`C_T ≈ 0,088` e `C_P ≈ 0,061`, valores plausíveis para hélice pequena de 3 pás dentro de duto.

### Anel de vórtice (prop wash)

Ao descer dentro do próprio fluxo de ar (razão `r = −v_ax / v_i` perto de 1, com
`v_i = √(T / 2ρA)`), cada rotor:

* perde até 28 % do empuxo;
* ganha turbulência aleatória (ruído colorido de ~25 Hz, desvio de 22 % do empuxo).

A controladora tenta compensar, o que produz a **vibração de prop wash** típica ao sair de
mergulhos e ao fazer split-S.

### Efeito solo

Usa a fórmula de Cheeseman–Bennett, `T_IGE/T = 1 / (1 − (R/4h)²)`, limitada. Com hélices de
45 mm, ele só aparece a poucos centímetros do chão, como no drone real.

## 4. Bateria LAVA II (LiHV)

Usa um circuito de Thevenin de primeira ordem:

```
V = N·OCV(SoC) − I·R0(SoC) − V_pol
dV_pol/dt = (I·R1 − V_pol) / τ
R0(SoC) = R0·(1 + 1,2·(1 − SoC)³)
```

* A curva OCV é de LiHV, de 4,35 V cheia até 3,30 V vazia.
* `R0 = 26 mΩ` no pack (células + fios + XT30) e `R1 = 12 mΩ` com `τ = 12 s`. A BetaFPV não
  publica a resistência interna, então esses são valores **estimados** para packs de 580 mAh
  de 95C.
* Com 25 A de carga (soco de throttle), a queda é de 0,7 a 1 V, e a tensão se recupera
  depois do soco.
* A tensão cai durante o voo e, com ela, a rotação máxima. O drone fica "mais mole" no fim da
  bateria, como na vida real.
* Consumo fixo: O4 ~4 W + FC/RX ~0,9 W, convertido em corrente pela tensão do momento.

## 5. Corpo rígido

* As equações de Newton–Euler em 6 graus de liberdade são integradas a **4 kHz** (o mesmo
  loop PID do F4 AIO).
* A **inércia é calculada peça por peça**: motores, dutos (anéis), AIO, O4, fios e bateria
  (caixa de 16 × 12,7 × 62 mm embaixo do frame). Resultado: Ixx ≈ 4,5·10⁻⁵, Iyy (yaw) ≈
  6,7·10⁻⁵, Izz ≈ 3,6·10⁻⁵ kg·m². O pitch é mais "pesado" que o roll porque a bateria é
  comprida no sentido frente-trás.
* **Efeito giroscópico** das 4 hélices: o termo `ω × h_rotores` entra na equação de Euler.
* **Reação de torque**: cada motor aplica `−s·τ_EM` no frame. Quando o motor acelera, isso
  dá o "chute" de yaw típico de whoops.
* **Arrasto**:
  * quadrático e anisotrópico, com Cd·A frontal de 3,9·10⁻³ m², lateral de 4,2·10⁻³ m² e
    vertical de 1,1·10⁻² m² (os dutos vistos de cima);
  * mais o **arrasto de rotor** (H-force), proporcional a `Σω · v_plano`;
  * mais um amortecimento angular aerodinâmico pequeno.
* **Vento** constante com rajadas (processo de Ornstein–Uhlenbeck, uma aproximação de
  Dryden).
* **Colisões**: 6 esferas (4 dutos, bateria, câmera) contra o chão, caixas, cilindros e
  esferas. Os contatos são resolvidos por impulsos sequenciais (PGS) com restituição e
  atrito de Coulomb. Os dutos amortecem pancadas como no drone real.

## 6. Controladora (Betaflight 4.5) com o dump de fábrica do Pico II

A configuração padrão vem do **`dump all` de um Pavo Pico II O4 de fábrica** (Betaflight 4.5.0,
STM32F405, alvo BETAFPVF405), guardado em `presets/pavo-pico-ii-o4-stock.txt`. O simulador lê
o dump com o mesmo leitor que aceita qualquer `diff all`/`dump all` colado na aba Betaflight.

| Configuração (dump) | Valor | O que muda no voo |
|---|---|---|
| Perfil de PID 1 "DJI O4" | roll 56/70/50/67, pitch 67/84/68/80, yaw 56/70/0/67 (P/I/D/F); D-min = D | Mais D que o padrão do BF: menos overshoot (3 % contra 14 % no modelo) |
| Perfil de PID 2 "O4 Pro" | roll 63/79/50/64, pitch 79/100/77/80, yaw 63/79/0/64 | Mais ganho para o O4 Pro, que é mais pesado |
| `dshot_idle_value` | 1150 (11,5 %) | Idle alto: desce mais devagar com throttle zerado e tem mais autoridade no prop wash |
| `airmode_start_throttle_percent` | 25 | O airmode só liga depois de passar 25 % de throttle uma vez após armar |
| Rates 1 | Actual 70/670, `throttle_limit_type = SCALE`, **60 %** | O stick todo em cima entrega 60 % de motor: empuxo/peso cai de **4,35:1 para 2,34:1** e o pairado fica em ~53 % do stick |
| Rates 2 | Actual 70/670, sem limite | Potência total |
| Filtros | giro LPF1 desligado, LPF2 PT1 500 Hz, filtro de RPM com 3 harmônicos, D-term PT1 dinâmico 75–150 Hz + 150 Hz | Pouco atraso no giro |
| TPA | 65 % no D a partir de 1300 (perfil 1) | |
| Anti-gravity / throttle boost | 80 / 5 | Segura a atitude em socos de throttle |
| `yaw_motors_reversed` | OFF | Hélices "props in" (padrão do BF) |
| Modos | ARM AUX4 1900–2100 · ANGLE AUX1 900–1200 · HORIZON AUX1 1300–1700 (ACRO no alto) · FLIP OVER AFTER CRASH AUX2 900–1100 · BEEPER AUX5 | |
| Bateria | aviso 3,50 V, crítico 3,40 V por célula | Avisos do OSD |
| `small_angle` | 180 | Arma em qualquer ângulo |
| `crashflip_expo` | 35 | Curva do turtle mode |
| Rádio | `serialrx_provider = SBUS` (RC3 → Goggles N3 → O4 → SBUS) | |

### Como a controladora é simulada

* **Rates:** "Actual" e "Betaflight", com as fórmulas do código, mais o limite de throttle
  SCALE/CLIP do rate profile.
* **PID com as escalas internas** do Betaflight (P × 0,032029, I × 0,244381, D × 0,000529,
  F × 0,013754, soma ÷ 1000). Assim os números do Configurator têm o mesmo peso aqui.
* **Filtros:** PT1 de giro (0 = desligado), D-term LPF1 dinâmico pela curva
  `dynLpfCutoffFreq` do BF (`dterm_lpf1_dyn_expo`), LPF2, yaw lowpass do P, suavização de RC
  e feedforward.
* **D on measurement**, D-min/D-max, iterm_relax (setpoint, 15 Hz), anti-gravity, throttle
  boost, TPA no D e pidsum_limit.
* **Mixer QuadX com airmode** (lógica do `mixer.c`), ativado por
  `airmode_start_throttle_percent`.
* **Modos por canal AUX**, com as faixas do dump: ACRO, HORIZON, ANGLE e **FLIP OVER AFTER
  CRASH (turtle)**. O turtle segue `applyFlipOverAfterCrashModeToMotors()`: escolhe os
  motores pelo stick, eles giram ao contrário (o modelo do motor aceita rotação reversa, com
  ~55 % de empuxo) e desligar a chave com o drone armado desarma.

**Validação do loop com o tune da BetaFPV:** um degrau de roll de 343°/s chega a 90 % em ~41 ms,
com pico 3 % acima do alvo e erro RMS de 0,8°/s. Com os PIDs padrão do BF, o mesmo degrau sobe
em ~37 ms, mas passa 14 % do alvo.

### O que fica aproximado

* O formato exato do feedforward (`averaging`, `jitter`, `boost`).
* O TPA de throttle baixo (`tpa_low_*`).
* O tempo do rc_smoothing automático (o simulador usa PT3 de 40 Hz).
* O filtro de RPM e o filtro de notch, representados por ruído de giro pequeno.

## 7. Câmera e vídeo (O4 → Goggles N3)

* A imagem é renderizada num **cubemap** e projetada com lente **olho de peixe equidistante**
  no FOV diagonal real: 117,6° no O4, 155° no O4 Pro e 159° no O4 Wide. O formato é 16:9,
  como nos Goggles N3.
* A **latência** é configurável (padrão 22 ms, típico do O4). A imagem mostra a pose do drone
  de N ms atrás.
* A inclinação da câmera (uptilt) é ajustável. O padrão de 20° é **estimado**, porque a
  BetaFPV não publica o ângulo do suporte.

## 8. Resultados da validação (`npm run report`)

| Grandeza | Simulador | Referência |
|---|---|---|
| AUW (O4 + LAVA II 580) | 82,9 g | 53,7 + 29,2 g |
| Empuxo estático máximo | 91,5 g/motor, 85 mil rpm, 29 A | ~85 g/motor (6,35:1), motor até 10,5 A |
| Throttle de pairado | 32 % de motor (53 % do stick com o limite de 60 %) | whoops 2S típicos: 30 a 45 % |
| Corrente em pairado | 3,5 A | — |
| Autonomia em pairado, 580 mAh | 8:16 | 7:40 (BetaFPV) |
| Autonomia em pairado, 680 mAh | 9:09 | 9:00 (BetaFPV) |
| Velocidade máxima nivelada | ~70 km/h | whoops 2S de 2": 60 a 80 km/h |

## 9. Limitações conhecidas e próximos passos

* Não há banco de empuxo público do LAVA 1102 com a GF 45mm-3. Com um teste em balança
  (thrust stand), basta trocar os alvos em `tools/calibrate.mjs`.
* O fluxo dentro do duto é modelado só pelos coeficientes globais, sem CFD.

## Fontes

* BetaFPV, Pavo Pico II: https://betafpv.com/products/pavo-pico-ii-brushless-whoop-quadcopter
* BetaFPV, LAVA II 2S: https://betafpv.com/products/lava-ii-2s-battery
* BetaFPV, motores LAVA 1102: https://betafpv.com/products/lava-series-1102-brushless-motors
* Review do Oscar Liang: https://oscarliang.com/betafpv-pavo-pico-ii/
* Review da FirstQuadcopter: https://www.firstquadcopter.com/reviews/betafpv-pavo-pico-ii-review/
* Review da DroneTrest: https://www.dronetrest.com/t/betafpv-pavo-pico-ii-review-tiny-dji-o4-surprisingly-spry/12112
* DJI, especificações do O4 Air Unit: https://www.dji.com/o4-air-unit/specs
* DJI, FPV Remote Controller 3: https://store.dji.com/product/dji-fpv-remote-controller-3
* Betaflight, CLI do 4.5: https://betaflight.com/docs/wiki/guides/archive/Betaflight-4.5-CLI-commands
