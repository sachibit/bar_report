// ══ タイムカード管理（管理画面用） ═══════════════════════
// 管理用GASプロジェクトに「tc.gs」として追加する。
// extra.gs の extraRoute(p) の先頭に次の1行を入れて使う：
//   const tc = tcRoute(p); if (tc) return tc;

function tcRoute(p){
  switch(p.mode){
    case 'tcList':  checkPass(p.pass); return {rows: tcListRows()};
    case 'tcFix':   checkPass(p.pass); return tcFix(p);
  }
  return null;
}

// 打刻を全件返す（見た目どおりの文字列で）
function tcListRows(){
  const sh = tcSheet();
  if(sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 6).getDisplayValues()
    .map(function(r){ return {date:r[0], name:r[1], shop:r[2], type:r[3], time:r[4], loc:r[5]}; });
}

// 打刻漏れを管理者が補う。元の打刻は消さず「管理者修正」として1行追記する
function tcFix(p){
  const date = String(p.date || ''), time = String(p.time || ''), name = String(p.name || '').trim();
  if(!/^\d{4}\/\d{2}\/\d{2}$/.test(date)) throw new Error('日付の形式が違います');
  if(!/^\d{1,2}:\d{2}$/.test(time))       throw new Error('時刻の形式が違います');
  if(!name)                               throw new Error('名前が空です');
  if(p.type !== 'in' && p.type !== 'out') throw new Error('種別が不正です');
  const sh = tcSheet();
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
  sh.appendRow([date, name, String(p.shop || ''), p.type === 'in' ? '出勤' : '退勤', time, '管理者修正（' + stamp + '）']);
  sh.getRange(sh.getLastRow(), 1, 1, 6).setBackground('#dbeafe'); // 修正行＝青
  updateTcSummary();
  return {ok: true};
}
