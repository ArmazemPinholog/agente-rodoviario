// ═══ Novo processo sem colidir com quem digita na planilha (18/12/2026) ═══
// Incidente: EST0975/26. O script inseria a linha EM BRANCO, ainda lia a
// planilha e só depois gravava. Nesse intervalo outra pessoa colou um modelo
// na mesma linha (parecia livre), os dois se misturaram e ela limpou tudo.
//
// Substitui a função _criarLinha inteira. Nada mais muda no Código.gs.
//   1. Tudo que exige leitura é feito ANTES de inserir: a linha já nasce preenchida.
//   2. Se alguém começou a preencher as linhas logo abaixo da última, pula essas linhas.
//   3. Alguns segundos depois confere se o processo continua lá; se sumiu, grava
//      de novo UMA vez, em outra linha nova. Nunca altera nem apaga linha existente.

// { token, acao:'criarLinha', campos: {cliente:'...', ...} }
function _criarLinha(body) {
  const feito = _inserirProcesso(body);
  try {
    // Fora da trava, para não segurar quem está salvando outro processo.
    Utilities.sleep(2500);
    if (!_processoSumiu(feito)) return { ok: true, linha: feito.linha };
  } catch (errConf) {
    // Sem conseguir conferir, não grava de novo: melhor o app avisar do que duplicar.
    Logger.log('⚠️ _criarLinha: gravou a linha ' + feito.linha + ' mas não conseguiu conferir: ' + errConf);
    return { ok: true, linha: feito.linha };
  }
  Logger.log('⚠️ _criarLinha: ' + feito.referencia + ' sumiu da linha ' + feito.linha + ' logo após gravar; gravando de novo em outra linha.');
  const denovo = _inserirProcesso(body);
  return { ok: true, linha: denovo.linha, regravado: true };
}

function _inserirProcesso(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const aba = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
    if (!aba) throw new Error('Aba "' + SHEET_NAME + '" nao encontrada');

    // ── Leituras: todas antes de inserir ──
    const numColunas = aba.getLastColumn();
    const cabecalhoOriginal = aba.getRange(2, 1, 1, numColunas).getValues()[0];
    const mapa = _mapaCampoParaColuna(cabecalhoOriginal);
    _fusoPlanilha(); // deixa o fuso em cache; _paraCelula leria a planilha no meio da gravação
    const referencia = String((body.campos || {}).referencia || '').trim();
    const ultimaLinha = _ultimaLinhaComDadosReais(aba);
    const antes = _contarReferencia(aba, mapa.referencia, referencia, ultimaLinha);
    const base = _pularLinhasEmUso(aba, ultimaLinha, cabecalhoOriginal); // por último: é o retrato mais recente
    const novaLinha = base + 1;

    // ── Gravação: nenhuma leitura até o flush, para ir tudo junto ──
    aba.insertRowAfter(base);
    // Só formatação (cor, borda, validação/dropdown) — sem fórmula nem valor.
    aba.getRange(ultimaLinha, 1, 1, numColunas)
       .copyTo(aba.getRange(novaLinha, 1, 1, numColunas), { formatOnly: true });
    _escreverCampos(aba, novaLinha, body.campos, mapa);
    SpreadsheetApp.flush();

    // Falha ao espelhar no Supabase não derruba a resposta: a linha já existe.
    try {
      _sincronizarLinhaUnica(aba, novaLinha, cabecalhoOriginal);
    } catch (errSync) {
      Logger.log('⚠️ _criarLinha: criou a linha ' + novaLinha + ' na planilha mas falhou ao espelhar no Supabase: ' + errSync);
    }
    // A planilha converte alguns textos ("0012" vira 12). Se nem agora ela é
    // reconhecida, não dá para conferir depois: nunca arrisca duplicar.
    const conferivel = _contarReferencia(aba, mapa.referencia, referencia, ultimaLinha) > antes;
    return { linha: novaLinha, referencia: referencia, coluna: mapa.referencia, antes: antes, perto: ultimaLinha, conferivel: conferivel };
  } finally {
    lock.releaseLock();
  }
}

// Linhas logo abaixo da última que alguém já começou a preencher (mesmo 1 célula).
// Fórmula e as duas colunas que costumam sobrar preenchidas não contam. Se as 20
// seguintes estiverem todas com algo, é sobra antiga, não gente digitando: ignora.
function _pularLinhasEmUso(aba, ultima, cabecalhoOriginal) {
  const MAX = 20;
  const qtd = Math.min(MAX, aba.getLastRow() - ultima);
  if (qtd <= 0) return ultima;
  const SOBRAS = ['tempo de resposta', 'classificacao de risco'];
  const ignorar = cabecalhoOriginal.map(function(h) { return SOBRAS.indexOf(_norm(h).replace(/\s+/g, ' ')) > -1; });
  const faixa = aba.getRange(ultima + 1, 1, qtd, cabecalhoOriginal.length);
  const formulas = faixa.getFormulas();
  const valores = faixa.getValues();
  let n = 0;
  while (n < qtd && valores[n].some(function(v, c) {
    return !ignorar[c] && !formulas[n][c] && v !== false && v !== null && String(v).trim() !== '';
  })) n++;
  if (n === MAX) return ultima;
  return ultima + n;
}

// Quantas vezes a referência aparece perto do fim da lista. Contar, em vez de só
// procurar, porque há cargas com a mesma referência em várias linhas.
function _contarReferencia(aba, coluna, referencia, perto) {
  if (coluna === undefined || !referencia) return 0;
  const ini = Math.max(3, perto - 40);
  const qtd = Math.min(aba.getLastRow(), perto + 80) - ini + 1;
  if (qtd <= 0) return 0;
  return aba.getRange(ini, coluna + 1, qtd, 1).getValues()
    .filter(function(l) { return String(l[0]).trim() === referencia; }).length;
}

function _processoSumiu(feito) {
  if (!feito.conferivel) return false;
  const aba = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
  return _contarReferencia(aba, feito.coluna, feito.referencia, feito.perto) <= feito.antes;
}
