'use client';

// 第2209便（2026-12-30）: 一覧に並ぶカード用のリンク。
// ★ next/link は、画面に入ったリンクの行き先を先に読む（先読み）。セラピスト一覧を開くだけで 65 回、
//   店舗一覧で 39 回の通信が出ていた（押されないページまで読む・ログイン中はそのたびに認証の確認も走る）。
// ★ ここでは、指やマウスが触れたときにだけ先読みを始める（押したときの速さはほぼそのまま）。
// ★ 使い方は next/link と同じ（<Link> を <CardLink> に置きかえるだけ）。
import Link from 'next/link';
import { useState, type ComponentProps } from 'react';

type Props = Omit<ComponentProps<typeof Link>, 'prefetch'>;

export function CardLink({ onMouseEnter, onTouchStart, onFocus, ...rest }: Props) {
  const [warm, setWarm] = useState(false);
  return (
    <Link
      {...rest}
      prefetch={warm ? null : false}
      onMouseEnter={(e) => { setWarm(true); onMouseEnter?.(e); }}
      onTouchStart={(e) => { setWarm(true); onTouchStart?.(e); }}
      onFocus={(e) => { setWarm(true); onFocus?.(e); }}
    />
  );
}
