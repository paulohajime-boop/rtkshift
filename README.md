# RTKShift

Correção de levantamentos RTK feitos com base em coordenada provisória, a partir do resultado do processamento da base no **IBGE-PPP**.

O aplicativo calcula o deslocamento entre a coordenada provisória da base e a coordenada processada e aplica esse deslocamento a todos os pontos do levantamento. A altura pode sair como altitude normal ou ortométrica (conforme o relatório do PPP) ou como altura elipsoidal. Há também a opção de conversão ponto a ponto pelo modelo hgeoHNOR.

É um arquivo HTML único: abre em qualquer navegador moderno, funciona sem internet e **não envia nenhum dado** para servidores. Todo o processamento acontece no próprio computador.

## Como usar

1. **Base corrigida:** arraste o `.zip` do IBGE-PPP (ou só o `.txt` de resumo, ou o relatório `.pdf`). Também é possível digitar as coordenadas.
2. **Pontos:** arraste o arquivo exportado da coletora (CSV ou TXT). Confira o separador, o tipo de decimal e o papel de cada coluna: nome, código, Norte, Leste, altura, latitude/longitude, status da solução, atributo (copiado como está) ou descartar.
3. **Base provisória:** por padrão é a primeira linha do arquivo, quando ela identifica a base (ex.: `set_base`). Outras linhas com o mesmo nome ou `set_base` também são tratadas como base. Se não houver, desmarque a opção e digite a coordenada.
4. **Opções:** tipo de altura e conversão (fator da base ou ponto a ponto).
5. **Resultado e exportação:** confira o deslocamento e os avisos (por exemplo, pontos sem solução FIX), escolha o formato de saída e baixe o arquivo corrigido e o relatório.

O arquivo corrigido contém **somente valores calculados**: nome, Norte, Leste e altura, com 3 casas decimais. Como opções, inclui o código, a latitude/longitude recalculada a partir do UTM corrigido (no formato da entrada ou em graus decimais), a outra altura (elipsoidal ou normal) e a base corrigida. Colunas da entrada só são copiadas quando marcadas como atributo ou status (por exemplo, precisões). A ordem das coordenadas, o separador, o decimal e o cabeçalho são configuráveis.

## Método

Sejam (N₀, E₀, h₀) a coordenada provisória da base e (N, E, h, H) a coordenada do PPP em SIRGAS2000, época 2000,4.

- **Planimetria:** ΔN = N − N₀ e ΔE = E − E₀ são somados a cada ponto, em UTM.
- **Altura elipsoidal:** Δh = h − h₀.
- **Altitude normal/ortométrica com o fator da base:** ΔH = H − h₀. É equivalente a aplicar o fator de conversão da base a todos os pontos.
- **Altitude normal ponto a ponto:** Hᵢ = hᵢ + ΔH − [F(pᵢ) − F(base)], onde F é o fator de conversão da grade hgeoHNOR, interpolado por *spline* bicúbica natural (janela de 12 × 12 nós). A altitude da base continua sendo a do relatório; a grade corrige só a variação do fator dentro da área.

Aplicar o deslocamento diretamente em UTM, em vez de deslocar a base no espaço (X, Y, Z), gera um erro da ordem de *deslocamento × distância à base ÷ 6.371 km*: menos de 1 mm para deslocamentos de alguns metros e pontos a alguns quilômetros. O aplicativo estima esse valor e avisa quando ele passa de 1 mm.

### Grades embutidas

| Grade | Fonte | Uso |
|---|---|---|
| hgeoHNOR2025 – Imbituba | IBGE, 2025 | Relatórios PPP com modelo `hgeoHNOR2025_IMBITUBA` |
| hgeoHNOR2020 – Imbituba | IBGE, 2020 | Relatórios PPP com modelo `hgeoHNOR_IMBITUBA` |

As grades originais estão no [servidor de arquivos do IBGE](https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/modelo_de_ondulacao_geoidal/). No aplicativo, elas ficam armazenadas em milímetros, compactadas (`src/grades/*.grd`). A interpolação reproduz, no milímetro, os fatores de conversão informados nos relatórios do IBGE-PPP com os modelos 2020 e 2025.

Os modelos MAPGEO2015 e hgeoHNOR (Santana) não têm grade embutida. Nesses casos, use a conversão pelo fator da base.

## Formatos aceitos

- **IBGE-PPP:** `.zip` completo, `.txt` de resumo (campos `UTMN`, `UTME`, `HGEO`, `MODELO`, `FATCOR`/`ONDGEO`, `HNOR`/`HORT`…) ou o relatório `.pdf`.
- **Pontos:** texto delimitado por vírgula, ponto e vírgula, tabulação ou espaços; decimal com ponto ou vírgula; com ou sem cabeçalho; codificação UTF-8 ou Windows-1252.

## Desenvolvimento

Requer [Node.js](https://nodejs.org/) 20 ou superior, sem dependências externas.

```bash
npm test          # testes automáticos
npm run build     # gera docs/index.html (arquivo único publicado)
```

Estrutura:

```
src/index.html       página (modelo)
src/styles.css       estilos
src/js/              geodesia, grade, arquivos (zip/pdf), pontos, ppp, correcao, app
src/grades/          grades hgeoHNOR compactadas
tools/build.mjs      monta o arquivo único em docs/
tools/converter-grade.mjs   converte uma grade do IBGE para o formato compacto
tests/               testes com dados fictícios
```

Para atualizar uma grade, baixe o arquivo do IBGE e rode, por exemplo:

```bash
node tools/converter-grade.mjs ibge/hgeoHNOR2025_fatores.txt hgeoHNOR2025_IMBITUBA "hgeoHNOR2025 – datum de Imbituba"
```

## Licença

© 2026 Paulo Hajime Gabasa Arimori. Distribuído sob a [PolyForm Shield License 1.0.0](LICENSE.md): o uso é livre, inclusive em trabalhos profissionais, mas não é permitido oferecer um produto concorrente baseado neste software.

Os modelos hgeoHNOR são produzidos e distribuídos pelo IBGE.
