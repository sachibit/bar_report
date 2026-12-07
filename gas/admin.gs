/**
 * BAR REPORT 管理用 API（データ読み取り・メンバー管理）
 *
 * 既存の日報送信用GASとは【別の】Apps Script プロジェクトとしてデプロイしてください。
 * （既存の記録処理には一切手を加えません）
 *
 * ── セットアップ手順 ──────────────────────────────────────
 * 1. https://script.google.com で「新しいプロジェクト」を作成
 * 2. このファイルの内容を Code.gs に貼り付け
 * 3. 下の SPREADSHEET_ID を日報スプレッドシートのIDに書き換える
 *    （シートのURL https://docs.google.com/spreadsheets/d/【この部分】/edit ）
 * 4. REPORT_SHEET_NAME を日報が記録されているシート名（画面下のタブ名）に合わせる
 * 5. ADMIN_PASSWORD を好きなパスワードに変更（admin.html のログインで使います）
 * 6. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *      - 実行ユーザー: 自分
 *      - アクセスできるユーザー: 全員
 *    → 承認を求められたら許可する
 * 7. 表示されたウェブアプリURL（https://script.google.com/macros/s/…/exec）を
 *      - admin.html の ADMIN_GAS_URL
 *      - index.html の ADMIN_GAS_URL
 *    の2箇所に貼る
 * 8. 動作確認: ブラウザで「ウェブアプリURL?mode=members」を開き、
 *    メンバー一覧のJSONが表示されればOK
 *
 * ※ コードを修正した場合は「デプロイ」→「デプロイを管理」→ 編集（鉛筆）→
 *   バージョン「新バージョン」で再デプロイしないと反映されません。
 *
 * ── LINE自動投稿のセットアップ手順 ────────────────────────
 * 1. https://developers.line.biz/console/ にログイン（LINEビジネスIDを作成）
 * 2. プロバイダーを作成 → 「Messaging API」チャネルを作成
 *    （LINE公式アカウントが自動で作られます。名前は「BAR 日報bot」など）
 * 3. チャネルの「Messaging API設定」タブで
 *    「チャネルアクセストークン（長期）」を発行 → 下の LINE_CHANNEL_ACCESS_TOKEN に貼る
 * 4. 同じタブで Webhook URL に このGASのウェブアプリURL（…/exec）を設定し、
 *    「Webhookの利用」をON。「応答メッセージ」はOFF推奨
 * 5. トークン貼り付け後、新バージョンで再デプロイ
 * 6. LINE公式アカウントの設定で「グループ・複数人トークへの参加を許可する」をON
 *    （LINE Official Account Manager → 設定 → 応答設定）
 * 7. botをスタッフのグループLINEに招待
 *    → 招待された瞬間にWebhookが飛び、グループIDが自動保存されます
 * 8. 確認: ブラウザで「ウェブアプリURL?mode=lineStatus&pass=パスワード」を開き
 *    {"token":true,"target":true} なら設定完了。日報の「完了」で自動投稿されます
 */

// ══ 設定（ここを書き換える）═══════════════════════════════
const SPREADSHEET_ID    = 'ここにスプレッドシートIDを貼る';
const REPORT_SHEET_NAME = 'シート1';    // 日報が記録されているシート名
const MEMBER_SHEET_NAME = 'メンバー';   // メンバー管理用シート（無ければ自動作成）
const ADMIN_PASSWORD    = 'ここにパスワードを設定';
// LINE Messaging API のチャネルアクセストークン（未設定ならLINE送信はスキップ）
const LINE_CHANNEL_ACCESS_TOKEN = '';

// 初期メンバー（メンバーシートが無いとき、最初のアクセス時に自動登録される）
const SEED_MEMBERS = [
  {name:'莉乃',   yomi:'りの'},
  {name:'もも',   yomi:'もも'},
  {name:'叶',     yomi:'かな'},
  {name:'とも',   yomi:'とも'},
  {name:'幸',     yomi:'さち'},
  {name:'あいり', yomi:'あいり'},
  {name:'ちひろ', yomi:'ちひろ'},
  {name:'竜',     yomi:'りゅう'},
  {name:'竜聖',   yomi:'りゅうせい'},
  {name:'まき',   yomi:'まき'},
  {name:'コウ',   yomi:'こう'}
];

// ══ エントリーポイント ═══════════════════════════════════
function doGet(e){
  const p = (e && e.parameter) || {};
  let result;
  try{
    switch(p.mode){
      case 'members':          // 日報アプリが使う（パスワード不要・表示中のみ）
        result = {members: getMembers(false)}; break;
      case 'login':
        checkPass(p.pass); result = {ok: true}; break;
      case 'reports':
        checkPass(p.pass); result = {reports: getReports()}; break;
      case 'allMembers':       // 管理画面用（非表示メンバーも含む）
        checkPass(p.pass); result = {members: getMembers(true)}; break;
      case 'addMember':
        checkPass(p.pass); result = addMember(p.name, p.yomi); break;
      case 'setMemberActive':
        checkPass(p.pass); result = setMemberActive(p.name, p.active); break;
      case 'sendLine':       // 日報アプリからの自動投稿（パスワード不要）
        result = sendLine(p.text); break;
      case 'punch':          // タイムカード打刻（日報アプリから・パスワード不要）
        result = writePunch(p.name, p.shop, p.type, p.loc); break;
      case 'tcSummary':      // 勤務集計の再計算（管理用）
        checkPass(p.pass); updateTcSummary(); result = {ok: true}; break;
      case 'tcList':         // 打刻一覧（管理画面）
        checkPass(p.pass); result = {rows: tcListRows()}; break;
      case 'tcFix':          // 打刻漏れの補正（管理画面）
        checkPass(p.pass); result = tcFix(p); break;
      case 'stockGet':       // 在庫マップの配置を取得（誰でも）
        result = {zones: getStock()}; break;
      case 'stockSave':      // 在庫マップの箱を追加・更新（誰でも）
        result = saveStock(p); break;
      case 'stockDelete':    // 在庫マップの箱を削除（誰でも）
        result = deleteStock(p.id); break;
      case 'lineStatus':     // LINE設定の確認用
        checkPass(p.pass);
        result = {
          token: !!LINE_CHANNEL_ACCESS_TOKEN,
          target: !!PropertiesService.getScriptProperties().getProperty('LINE_TARGET_ID')
        };
        break;
      default:
        result = {error: 'unknown mode'};
    }
  }catch(err){
    result = {error: err && err.message === 'auth' ? 'auth' : String(err)};
  }
  const json = JSON.stringify(result);
  if(p.callback){ // JSONP（index.html / admin.html からの呼び出し）
    return ContentService.createTextOutput(p.callback + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function checkPass(pass){
  if(String(pass || '') !== ADMIN_PASSWORD) throw new Error('auth');
}

// ══ LINE 自動投稿 ════════════════════════════════════════
// LINE の Webhook 受信。botがグループに招待される／グループで発言があると
// そのグループIDを保存し、以後の日報自動投稿の宛先にする。
function doPost(e){
  try{
    const body = JSON.parse(e.postData.contents);
    (body.events || []).forEach(function(ev){
      const src = ev.source || {};
      const id = src.groupId || src.roomId || src.userId;
      if(id && (ev.type === 'join' || ev.type === 'memberJoined' || ev.type === 'message')){
        PropertiesService.getScriptProperties().setProperty('LINE_TARGET_ID', id);
      }
    });
  }catch(err){ /* Webhook検証など空のリクエストは無視 */ }
  return ContentService.createTextOutput('ok');
}

function sendLine(text){
  text = String(text || '').trim();
  if(!text) throw new Error('本文が空です');
  if(!LINE_CHANNEL_ACCESS_TOKEN) throw new Error('LINEトークン未設定');
  const target = PropertiesService.getScriptProperties().getProperty('LINE_TARGET_ID');
  if(!target) throw new Error('送信先グループが未登録です（botをグループに招待してください）');
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: {Authorization: 'Bearer ' + LINE_CHANNEL_ACCESS_TOKEN},
    payload: JSON.stringify({to: target, messages: [{type: 'text', text: text}]}),
    muteHttpExceptions: true
  });
  if(res.getResponseCode() !== 200){
    throw new Error('LINE送信失敗: ' + res.getContentText().slice(0, 200));
  }
  return {ok: true};
}

// ══ 日報データ ═══════════════════════════════════════════
// 全行を生の配列で返す（A列=index 0、B列=index 1 …）。列の対応は admin.html 側で
// A=店舗 / B=日付 / C=担当 / D=組数 / H=売上合計 / U=発注内容 として参照する。
// 日付セルは yyyy-MM-dd 文字列に変換。ヘッダー行は admin.html 側の日付判定で除外される。
function getReports(){
  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(REPORT_SHEET_NAME);
  if(!sh) throw new Error('日報シートが見つかりません: ' + REPORT_SHEET_NAME);
  return sh.getDataRange().getValues().map(function(r){
    return r.map(function(v){
      return (v instanceof Date) ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd') : v;
    });
  });
}

// ══ メンバー管理 ═════════════════════════════════════════
function memberSheet(){
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(MEMBER_SHEET_NAME);
  if(!sh){
    sh = ss.insertSheet(MEMBER_SHEET_NAME);
    sh.appendRow(['名前', 'よみがな', '表示']);
    SEED_MEMBERS.forEach(function(m){ sh.appendRow([m.name, m.yomi, 1]); });
  }
  return sh;
}

function getMembers(includeHidden){
  const rows = memberSheet().getDataRange().getValues();
  const out = [];
  for(let i = 1; i < rows.length; i++){
    const name = String(rows[i][0] || '').trim();
    if(!name) continue;
    const active = String(rows[i][2]) !== '0';
    if(includeHidden || active){
      out.push({name: name, yomi: String(rows[i][1] || ''), active: active ? 1 : 0});
    }
  }
  return out;
}

function addMember(name, yomi){
  name = String(name || '').trim();
  if(!name) throw new Error('名前が空です');
  const dup = getMembers(true).some(function(m){ return m.name === name; });
  if(dup) throw new Error('同名のメンバーが既に存在します');
  memberSheet().appendRow([name, String(yomi || '').trim(), 1]);
  return {ok: true};
}

function setMemberActive(name, active){
  const sh = memberSheet();
  const rows = sh.getDataRange().getValues();
  for(let i = 1; i < rows.length; i++){
    if(String(rows[i][0]).trim() === String(name || '').trim()){
      sh.getRange(i + 1, 3).setValue(String(active) === '1' ? 1 : 0);
      return {ok: true};
    }
  }
  throw new Error('メンバーが見つかりません: ' + name);
}

// ══ タイムカード ═════════════════════════════════════════
const TC_SHEET_NAME     = 'タイムカード';
const TC_SUM_SHEET_NAME = '勤務集計';

function tcSheet(){
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(TC_SHEET_NAME);
  if(!sh){
    sh = ss.insertSheet(TC_SHEET_NAME);
    sh.appendRow(['日付', '名前', '店舗', '種別', '時刻', '位置判定']);
    const h = sh.getRange(1, 1, 1, 6);
    h.setBackground('#2c2825'); h.setFontColor('#ffffff'); h.setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// 打刻を記録。日付は正午基準の「業務日」（深夜1時の退勤は前日扱い）
function writePunch(name, shop, type, loc){
  name = String(name || '').trim();
  if(!name) throw new Error('名前が空です');
  const sh = tcSheet();
  const now = new Date();
  const biz = new Date(now);
  if(now.getHours() < 12) biz.setDate(biz.getDate() - 1);
  const dateStr = Utilities.formatDate(biz, 'Asia/Tokyo', 'yyyy/MM/dd');
  const timeStr = Utilities.formatDate(now, 'Asia/Tokyo', 'HH:mm');
  sh.appendRow([dateStr, name, String(shop || ''), type === 'in' ? '出勤' : '退勤', timeStr, String(loc || '')]);
  // 遠隔＝赤、位置情報なし＝黄で行に色付け
  const lastRow = sh.getLastRow();
  const l = String(loc || '');
  if(l.indexOf('遠隔') >= 0)      sh.getRange(lastRow, 1, 1, 6).setBackground('#fee2e2');
  else if(l === '位置情報なし')   sh.getRange(lastRow, 1, 1, 6).setBackground('#fef9c3');
  updateTcSummary();
  return {ok: true};
}

// 月別・人別の出勤日数と合計勤務時間（h）を「勤務集計」シートに書き出す
function updateTcSummary(){
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const tc = ss.getSheetByName(TC_SHEET_NAME);
  if(!tc || tc.getLastRow() < 2) return;
  let sum = ss.getSheetByName(TC_SUM_SHEET_NAME);
  if(!sum) sum = ss.insertSheet(TC_SUM_SHEET_NAME);
  sum.clear();

  const rows = tc.getRange(2, 1, tc.getLastRow() - 1, 6).getDisplayValues(); // 時刻がDate型になるのを防ぐ
  // {month: {name: {date: {in, out}}}}
  const map = {};
  rows.forEach(function(r){
    const d = new Date(r[0]);
    if(isNaN(d)) return;
    const month = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM');
    const dateKey = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
    const name = String(r[1] || '').trim();
    const type = String(r[3] || '');
    const time = String(r[4] || '');
    if(!name || !time) return;
    map[month] = map[month] || {};
    map[month][name] = map[month][name] || {};
    map[month][name][dateKey] = map[month][name][dateKey] || {};
    // 同日の複数打刻は 出勤=最初 / 退勤=最後 を採用
    if(type === '出勤'){
      if(!map[month][name][dateKey].in) map[month][name][dateKey].in = time;
    }else{
      map[month][name][dateKey].out = time;
    }
  });

  const out = [['月', '名前', '出勤日数', '合計勤務時間(h)']];
  Object.keys(map).sort().forEach(function(month){
    Object.keys(map[month]).sort().forEach(function(name){
      let days = 0, totalMin = 0;
      Object.keys(map[month][name]).forEach(function(dateKey){
        const rec = map[month][name][dateKey];
        if(rec.in && rec.out){
          days++;
          const ip = rec.in.split(':'), op = rec.out.split(':');
          let mins = (Number(op[0]) * 60 + Number(op[1])) - (Number(ip[0]) * 60 + Number(ip[1]));
          if(mins < 0) mins += 24 * 60; // 20:00出勤 → 翌1:00退勤 の日跨ぎ対応
          totalMin += mins;
        }
      });
      out.push([month, name, days, Math.round(totalMin / 6) / 10]);
    });
  });
  sum.getRange(1, 1, out.length, 4).setValues(out);
  const h = sum.getRange(1, 1, 1, 4);
  h.setBackground('#2c2825'); h.setFontColor('#ffffff'); h.setFontWeight('bold');
  sum.setFrozenRows(1);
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

// ══ 在庫マップ（お酒ストック配置図） ═════════════════════════
// stock.html から呼ばれる。リンクを知っている人なら誰でも配置を編集できる。
// 「配置図」シートに 1行=1箱 で保存（id / 名前 / 色 / x / y / 幅 / 高さ / 更新日時）。
// x・y・幅・高さは置き場全体を100としたときの%。
const STOCK_SHEET_NAME = '配置図';
const STOCK_SEED = [
  ['sake',     '焼酎・日本酒',       '#3b5ba5',  0,  3, 47, 29],
  ['gin',      'ジン',               '#3f9b6b', 53,  3, 45, 29],
  ['stock',    '焼酎ストック・色々', '#8a8178',  0, 37, 28, 44],
  ['ume',      '梅酒',               '#b4569b', 50, 37, 23, 21],
  ['oshibori', 'おしぼり',           '#4fa3c7', 51, 61, 22, 16],
  ['beaver',   'ビーバー',           '#e0b43c', 28, 70, 26, 22],
  ['wh',       'ウイスキー',         '#d49a1e', 77, 37, 22, 56]
];

function stockSheet(){
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(STOCK_SHEET_NAME);
  if(!sh){
    sh = ss.insertSheet(STOCK_SHEET_NAME);
    sh.appendRow(['id', '名前', '色', 'x', 'y', '幅', '高さ', '更新']);
    const h = sh.getRange(1, 1, 1, 8);
    h.setBackground('#2c2825'); h.setFontColor('#ffffff'); h.setFontWeight('bold');
    sh.setFrozenRows(1);
    const now = new Date();
    sh.getRange(2, 1, STOCK_SEED.length, 8).setValues(STOCK_SEED.map(function(r){ return r.concat([now]); }));
  }
  return sh;
}

function getStock(){
  const rows = stockSheet().getDataRange().getValues();
  const out = [];
  for(let i = 1; i < rows.length; i++){
    const id = String(rows[i][0] || '').trim();
    if(!id) continue;
    out.push({id: id, n: String(rows[i][1] || ''), c: String(rows[i][2] || ''),
      x: Number(rows[i][3]) || 0, y: Number(rows[i][4]) || 0,
      w: Number(rows[i][5]) || 15, h: Number(rows[i][6]) || 15});
  }
  return out;
}

function stockNum(v, min, max, def){
  const n = Number(v);
  return isNaN(n) ? def : Math.max(min, Math.min(max, Math.round(n)));
}

function saveStock(p){
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try{
    const sh = stockSheet();
    const rows = sh.getDataRange().getValues();
    let id = String(p.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    let rowIdx = -1;
    if(id){
      for(let i = 1; i < rows.length; i++){ if(String(rows[i][0]) === id){ rowIdx = i + 1; break; } }
    }else{
      id = 'z' + Date.now().toString(36);
    }
    const old = rowIdx > 0 ? rows[rowIdx - 1] : [id, '新しい箱', '#8a8178', 40, 80, 20, 14];
    const has = function(k){ return p[k] !== undefined && p[k] !== ''; };
    const name = has('n') ? String(p.n).trim().slice(0, 20) : String(old[1]);
    const color = has('c') && /^#[0-9a-fA-F]{6}$/.test(p.c) ? p.c : String(old[2]);
    const w = has('w') ? stockNum(p.w, 8, 100, 20) : Number(old[5]);
    const h = has('h') ? stockNum(p.h, 8, 100, 14) : Number(old[6]);
    const x = has('x') ? stockNum(p.x, 0, 100 - w, 0) : Number(old[3]);
    const y = has('y') ? stockNum(p.y, 0, 100 - h, 0) : Number(old[4]);
    const row = [id, name || '箱', color, x, y, w, h, new Date()];
    if(rowIdx > 0) sh.getRange(rowIdx, 1, 1, 8).setValues([row]);
    else sh.appendRow(row);
    return {ok: true, id: id};
  }finally{
    lock.releaseLock();
  }
}

function deleteStock(id){
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try{
    const sh = stockSheet();
    const rows = sh.getDataRange().getValues();
    for(let i = rows.length - 1; i >= 1; i--){
      if(String(rows[i][0]) === String(id || '')){ sh.deleteRow(i + 1); return {ok: true}; }
    }
    return {ok: true};
  }finally{
    lock.releaseLock();
  }
}
