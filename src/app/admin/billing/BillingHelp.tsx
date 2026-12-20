'use client';

// 請求書の「？ 使い方」（第2161便・2026-12-20・カッキーさん「文を短く・整理整頓」）。/admin・/staff・/moderation の請求書で同じもの。
// ★ 日にちは、期限＝発行した月の25日・帯＝20日から（BillingAdmin の noticeFrom）・自動の催促＝期限の翌日と5日後（lib/invoiceAutoRemind.ts）。変えたらここも直す。
import type { ReactNode } from 'react';

type Go = 'issue' | 'unpaid' | 'contracts';

const CALENDAR: { day: string; title: string; note: string; auto?: boolean }[] = [
  { day: '1日', title: '発行', note: '来月分を前払いで' },
  { day: '20日', title: 'お願いの帯', note: '未入金の店に出せる' },
  { day: '25日', title: '支払い期限', note: 'ここまでに入金を確認' },
  { day: '26日', title: '催促メール', note: '5日後にもう一度', auto: true },
];

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="space-y-2.5">
      {items.map((t, i) => (
        <li key={i} className="flex gap-2.5">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-pink-600 text-[13px] font-black text-white">{i + 1}</span>
          <span className="min-w-0 leading-relaxed">{t}</span>
        </li>
      ))}
    </ol>
  );
}

function Card({ title, when, open, openLabel, note, children }: { title: string; when: string; open?: () => void; openLabel?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col border border-slate-200 bg-white">
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-[16px] font-black leading-snug">{title}</h3>
          <p className="text-[13px] text-slate-500">{when}</p>
        </div>
        {open && <button type="button" onClick={open} className="ml-auto shrink-0 border border-pink-300 bg-white px-3 py-1.5 text-[13px] font-bold text-pink-600 hover:bg-pink-50">{openLabel}</button>}
      </div>
      <div className="flex-1 px-4 py-4">{children}</div>
      {note && <p className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-[13px] leading-relaxed text-slate-600">{note}</p>}
    </section>
  );
}

export function BillingHelp({ onOpen, canEditSettings }: { onOpen: (p: Go) => void; canEditSettings: boolean }) {
  const faq: [string, ReactNode][] = [
    ['金額をまちがえて発行した', <>「請求書を見る」→<b>「取り消して作り直す」</b>。店舗様には「取り消し」と出ます。</>],
    ['まちがえて入金済みにした', <>「③ 入金済み」の「請求書を見る」→<b>「入金待ちに戻す」</b>。</>],
    ['PDF がほしい', <>請求書の画面で<b>「印刷・PDFで保存」</b>。</>],
    ['「11月分」はいつの請求？', <>10月1日に発行、10月25日が期限です（前払い）。</>],
    ['屋号・振込先を変えたい', canEditSettings ? <>「⚙ 設定」で直します。発行済みの分は変わりません。</> : <>運営の責任者に伝えてください。</>],
  ];
  return (
    <div className="mt-4 space-y-4 text-[15px]">
      <section className="border border-slate-200 bg-white px-4 py-4">
        <h2 className="mb-3 text-lg font-black">毎月の流れ</h2>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CALENDAR.map((c) => (
            <li key={c.day} className="border-l-4 border-pink-500 bg-pink-50/60 px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-[18px] font-black leading-tight text-pink-600">{c.day}{c.auto && <span className="bg-slate-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">自動</span>}</p>
              <p className="mt-0.5 font-bold">{c.title}</p>
              <p className="text-[12.5px] text-slate-500">{c.note}</p>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="請求書を発行する" when="毎月1日ごろ" open={() => onOpen('issue')} openLabel="① を開く" note="店舗様のマイページに出て、お知らせのメールも届きます。">
          <Steps items={[
            <><b>「中身を確かめる」</b>で、金額と請求先を見る</>,
            <>合っていれば、店に<b>チェック</b>を入れる</>,
            <>下の<b>発行するボタン</b>を押す</>,
          ]} />
        </Card>

        <Card title="入金を確かめる" when="振込があったら" open={() => onOpen('unpaid')} openLabel="② を開く" note={<><b className="text-rose-600">期限の25日までに済ませてください。</b>入金待ちのままだと、支払い済みの店にも催促メールが届きます。</>}>
          <Steps items={[
            <><b>「入金の候補」</b>を見る（毎朝9時に更新）</>,
            <>店と金額が合っていれば<b>「この請求書の入金にする」</b></>,
            <>候補に無いとき・現金のときは、店の<b>「入金済みにする」</b></>,
          ]} />
        </Card>

        <Card title="入金がまだの店" when="20日を過ぎたら" open={() => onOpen('unpaid')} openLabel="② を開く" note="入金済みにすると、帯は消えて、自動の催促も止まります。">
          <dl className="space-y-2.5">
            {([
              ['20日から', <><b>「マイページに帯を出す」</b>でお支払いのお願い</>],
              ['26日', <>催促メールと赤い帯（<b>自動</b>）</>],
              ['その5日後', <>もう一度メール（<b>自動</b>）</>],
              ['手で送る', <><b>「期限切れメールを送る」</b></>],
            ] as [string, ReactNode][]).map(([k, v]) => (
              <div key={k} className="flex gap-3">
                <dt className="w-[5.2em] shrink-0 font-bold text-pink-600">{k}</dt>
                <dd className="min-w-0 leading-relaxed">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card title="新しい店の料金を入れる" when="契約したら" open={() => onOpen('contracts')} openLabel="契約を開く" note="キャンペーンは期間を「◯月分まで」に。割引も同じ画面で足せます。">
          <Steps items={[
            <>その店の<b>「料金を入れる」</b>を押す</>,
            <>品目と期間を選ぶ（ふつうは<b>「ずっと」</b>）</>,
            <>宛名・メールは<b>「③ 請求先・支払い方法」</b>で直す</>,
          ]} />
        </Card>
      </div>

      <section className="border border-slate-200 bg-white">
        <h3 className="border-b border-slate-100 px-4 py-3 text-[16px] font-black">こんなときは</h3>
        <dl className="divide-y divide-slate-100">
          {faq.map(([q, a]) => (
            <div key={q} className="px-4 py-3 sm:flex sm:gap-4">
              <dt className="font-bold sm:w-[15em] sm:shrink-0">{q}</dt>
              <dd className="mt-0.5 leading-relaxed text-slate-600 sm:mt-0">{a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
