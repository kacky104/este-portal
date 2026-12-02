// 「出勤をサイトへ」とホームに出す【うまくいっていないこと】を、記録から決める（第1275便・2026-10-07）。
//
// ★★★ 何が起きていたか:
//   画面は「更新できないときは止めて、赤い枠でここに出します」と言っているのに、
//   赤い枠は【送る前に止めた理由】（計画の blockers）しか出していなかった。
//   送ったあとの失敗（読み直したら合わない・ログインできない・通信が確認できない）は、「更新結果」にしか残らない。
//   → ラビリンス様の駅ちかは、10/6 夕方〜10/7 夕方の12回、出勤が1件も入っていなかったのに、
//     「出勤をサイトへ」は「出勤 自動更新中」のままだった。気づいたのは店舗様からの連絡。
//   自動が切られたとき（3回続けて反映できなかった）も、ホームは「出勤の自動更新が未設定です」としか出なかった。
//
// ★ 決まり: 記録（salon_media_audit）を新しい順に見て、【いちばん新しい決め手】で決める。
//   ・うまくいった回（反映できた／確かめて同じだった）が先に出たら、問題なし。
//   ・うまくいかなかった回が先に出たら、それを出す。
//   ★ 「送る前に止めた理由」（plan_work の stopped）はここでは出さない。計画の赤い枠がもう出している（二度言わない）。
//
// ★ ここは純粋関数だけ。DB を読むのは actions/mediaCredentials.ts の getMediaOverview。

export type WorkProblemKind =
  | 'login'          // ログインに続けて失敗している
  | 'site_down'      // ★ 第2083便: 相手サイトがメンテナンス中・つながらない（ログイン画面が開かない）。自動で戻る＝お店の方は何もしなくてよい
  | 'not_reflected'  // 送ったが、読み直したら合わなかった／保存できなかった／相手の画面を読めなかった
  | 'not_sent'       // 送らずに止めた（内容が新しくなっていた など）
  | 'held'           // ★ 第1277便: 自動が、送る前に止めている（減り方・変更が大きい）。人が「いますぐ更新する」を押すと送れる
  | 'unconfirmed'    // 通信が最後まで確認できなかった（届いたかどうか分からない）
  | 'auto_off';      // 3回続けて反映できなかったため、自動を止めた

export type WorkProblem = {
  kind: WorkProblemKind;
  /** いつのことか（ISO） */
  at: string;
};

export type WorkProblemRow = {
  event: string;
  outcome: string;
  /** ISO */
  createdAt: string;
  detail?: unknown;
};

/** ログインの失敗を「続いている」と見なす回数。★ 1回きりの失敗（相手サイトの一時的な不調）で赤くしない */
export const WORK_PROBLEM_LOGIN_STREAK = 2;

/**
 * ★ 第2083便（カッキーさん・2026-12-03）: 相手サイトの都合（メンテナンス・サーバーの不調）でログインできなかった回の理由。
 *   エステ魂の 0:00〜3:00 のメンテナンスで、オイルクエスト様のホームに「ログインできていません（赤）」が出ていた。
 *   ID・パスワードの問題ではない（お店の方に直せることが無い）ので、別の札（黄色・自動で戻ります）にする。
 */
const SITE_SIDE_REASONS: readonly string[] = ['http_error', 'maintenance'];

/** 自動が送る前に止めたとき、ホームにも出す理由の種類（lib/workPlan.ts の blockers の kind） */
const HELD_KINDS: readonly string[] = ['shrink_too_much', 'change_too_large'];

/** 出勤を【書く・読み直す】段の名前（駅ちか・エステ魂）。★ ここで切れると「届いたか分からない」 */
const WORK_WRITE_PURPOSES: readonly string[] = ['write_work', 'verify_work', 'esutama_work_save', 'esutama_work_verify'];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/**
 * @param rows 新しい順。このサイト（店×媒体×枠）の
 *   login / credential_saved / read_work / plan_work / write_work / verify_work / relay_gave_up / relay_expired / link_mode_changed
 */
export function workProblemOf(rows: ReadonlyArray<WorkProblemRow>): WorkProblem | null {
  // ── ログイン（どの流れのログインでも、同じ ID・パスワードを使っている）──
  let loginFails = 0;
  let loginFailAt: string | null = null;
  let loginSettled = false;   // ★ 通った回より古い失敗は数えない
  let siteFails = 0;          // ★ 第2083便: 相手サイトの都合で開けなかった回
  let siteFailAt: string | null = null;
  // ── 出勤 ──
  let found: WorkProblem | null = null;

  for (const r of rows) {
    const d = obj(r.detail);

    // ★ 保存し直した。ログインは数え直し。それより前の出勤の失敗も、古い ID・パスワードでの話
    if (r.event === 'credential_saved') break;

    if (r.event === 'login') {
      if (loginSettled) continue;
      if (r.outcome === 'ok') { loginSettled = true; continue; }
      if (r.outcome === 'failed') {
        // ★ 第2083便: 相手サイトの都合（メンテナンス等）は別に数える。★ ID・パスワード違いが1回でも混じったら、今までどおり「ログイン」
        if (SITE_SIDE_REASONS.includes(String(d['reason'] ?? ''))) {
          if (siteFailAt === null) siteFailAt = r.createdAt;
          siteFails += 1;
        } else {
          if (loginFailAt === null) loginFailAt = r.createdAt;
          loginFails += 1;
        }
      }
      continue;
    }

    // ★ 店舗様の画面にたたんである行（途中経過）は、決め手にしない。
    //   ★ うまくいかなかった行は、印が付いていても見る（lib/mediaAudit.ts の isShopVisibleAudit と同じ決まり）。
    //   ★ ただし「読めた」行は、ログインが通っている証拠として使う。
    if (d['shopVisible'] === false && r.outcome !== 'failed') {
      if (r.event === 'read_work' && r.outcome === 'ok') loginSettled = true;
      continue;
    }

    if (r.event === 'link_mode_changed') {
      if (d['reason'] === 'auto_gave_up') found = { kind: 'auto_off', at: r.createdAt };
      // ★ それ以外の切り替え（店舗様が自動を入れ直した・止めた・向きを変えた）＝仕切り直し。それより前は見ない
      break;
    }

    if (r.event === 'write_work') {
      if (r.outcome === 'ok') break;
      // ★ エステ魂の「変更なしで終わった回」（相手サイトを読んで、同じだと確かめた回）
      if (r.outcome === 'stopped' && d['saved'] === 0 && d['changed'] === 0) break;
      found = { kind: r.outcome === 'failed' ? 'not_reflected' : 'not_sent', at: r.createdAt };
      break;
    }
    if (r.event === 'verify_work') {
      if (r.outcome === 'ok') break;
      if (r.outcome === 'failed') { found = { kind: 'not_reflected', at: r.createdAt }; break; }
      continue;
    }
    if (r.event === 'read_work') {
      if (r.outcome === 'failed') { found = { kind: 'not_reflected', at: r.createdAt }; break; }
      loginSettled = true;   // ★ 読めた＝ログインは通っている
      continue;
    }
    if (r.event === 'plan_work') {
      // ★★★ 第1277便: 自動が「減り方・変更が大きい」で止めている回は、ホームに出す（kind 'held'）。
      //   ★ 「出勤をサイトへ」は計画の赤い枠がもう出しているので、そちらの画面では二度言わない（WorkSend 側で出さない）。
      //   ★ ホームは「出勤は自動で更新しています」と言い切っていた＝当日欠勤が止まっていても気づけなかった。
      if (r.outcome === 'stopped' && d['intent'] === 'work_auto' && HELD_KINDS.includes(String(d['held'] ?? ''))) {
        found = { kind: 'held', at: r.createdAt };
        break;
      }
      // ★ それ以外の「送る前に止めた理由」（出勤が1件も入っていない など）は、計画の赤い枠に任せる（仕切りにする）
      if (r.outcome === 'stopped' || r.outcome === 'failed') break;
      // ★ 確かめて、変わるところが無かった＝合っている
      if (r.outcome === 'ok' && (d['changes'] === 0 || d['changed'] === 0)) break;
      // ★ 変わるところがある確認（まだ送っていない）は決め手にしない。ただしログインは通っている
      loginSettled = true;
      continue;
    }
    if (r.event === 'relay_gave_up' || r.event === 'relay_expired') {
      // ★ 通信の打ち切りは、出勤以外の流れ（写メ日記の取り込み・即ヒメ など）でも同じ名前で残る。
      //   ★ 【出勤を書く・読み直す段】で切れたときだけ出す（detail.purpose）。分からない行は出さない（他の流れの話を出勤の話にしない）。
      if (!WORK_WRITE_PURPOSES.includes(String(d['purpose'] ?? ''))) continue;
      found = { kind: 'unconfirmed', at: r.createdAt };
      break;
    }
  }

  // ★ ログインの失敗が続いているなら、そちらを先に言う（出勤が反映できない理由そのもの。直す場所も違う）。
  //   ★ ここまでに数えた失敗は、見つけた出勤の行より【新しい】ものだけ。
  if (loginFails >= WORK_PROBLEM_LOGIN_STREAK && loginFailAt !== null) return { kind: 'login', at: loginFailAt };
  // ★ 第2083便: ID・パスワード違いは無く、相手サイトの都合だけが続いているときは「サイト側がつながらない」（黄色）
  if (loginFails === 0 && siteFails >= WORK_PROBLEM_LOGIN_STREAK && siteFailAt !== null) return { kind: 'site_down', at: siteFailAt };
  return found;
}

/**
 * 画面に出す文。★ 何が起きているか → 何をすればよいか、の順。内部の言葉を出さない。
 * @param when 「10/7 15:20」の形（呼ぶ側が作る）
 * @param names いまの画面での呼び名（コネックエフとフクエスリンクで違う）
 */
export function workProblemText(
  p: WorkProblem,
  label: string,
  when: string,
  names: { loginScreen: string; logScreen: string; autoOn: boolean },
): { title: string; body: string; link: 'login' | 'log' | null } {
  switch (p.kind) {
    case 'login':
      return {
        title: label + 'にログインできていません（' + when + '）',
        body:
          '「' + names.loginScreen + '」で、いまの ID・パスワードをご確認ください。' +
          '保存し直すと、すぐに試します。直るまで、自動の更新は1時間に1回だけ試します。',
        link: 'login',
      };
    case 'site_down':
      return {
        title: label + 'がメンテナンス中か、つながりにくくなっています（' + when + '〜）',
        body: label + '側の都合です。ID・パスワードはそのままで大丈夫です。つながるようになると、次の自動更新から元に戻ります。',
        link: null,
      };
    case 'not_reflected':
      return {
        title: when + ' の更新が、' + label + 'に反映できていません',
        body:
          '「いますぐ更新する」をお試しください。' + label + 'の管理画面で、出勤が合っているかもご確認ください。' +
          '続くときは「' + names.logScreen + '」の時刻を添えて運営にお知らせください。',
        link: 'log',
      };
    case 'not_sent':
      return {
        title: when + ' の更新は、' + label + 'へ送らずに止めました',
        body: '「いますぐ更新する」を押すと、いまの内容で送り直します。理由は「' + names.logScreen + '」に出ています。',
        link: 'log',
      };
    case 'held':
      return {
        title: when + ' の自動更新は、' + label + 'へ送る前に止めています',
        body: '変わる量が大きいためです。内容が合っていれば「いますぐ更新する」を押してください（いまの内容で更新します）。',
        link: null,
      };
    case 'unconfirmed':
      return {
        title: when + ' の更新は、' + label + 'に届いたか確認できませんでした',
        body: label + 'の管理画面で出勤をご確認のうえ、「いますぐ更新する」をお試しください。',
        link: 'log',
      };
    case 'auto_off':
      return {
        title: '3回続けて反映できなかったため、' + when + ' に自動更新を止めました',
        body: names.autoOn
          ? '「' + names.logScreen + '」で理由をご確認ください。'
          : '下のボタンで、もう一度自動更新にできます。理由は「' + names.logScreen + '」に出ています。',
        link: 'log',
      };
  }
}

/** ホームの行に出す1行（短く）。★ 詳しい説明は「出勤をサイトへ」に任せる */
export function workProblemShort(p: WorkProblem): string {
  switch (p.kind) {
    case 'login': return 'ログインできていません';
    case 'site_down': return 'サイトがメンテナンス中・つながりにくい（自動で戻ります）';
    case 'not_reflected': return '出勤の更新が反映できていません';
    case 'not_sent': return '出勤の更新を送らずに止めました';
    case 'held': return '出勤の自動更新を止めています（変わる量が大きいため）';
    case 'unconfirmed': return '出勤の更新が届いたか確認できていません';
    case 'auto_off': return '出勤の自動更新が止まりました';
  }
}
