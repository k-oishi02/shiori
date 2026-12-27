import { useState } from 'react';
import { Map, Copy, Check, LogIn, Sparkles, FolderOpen, MailCheck } from 'lucide-react';
import type { PendingInviteHint } from '../lib/firebase';

interface AuthScreenProps {
  statusText: string;
  loading: boolean;
  unauthorizedUid: string | null;
  pendingInvite?: PendingInviteHint | null;
  errorText: string | null;
  onGoogleSignIn: () => void;
  onEnterLocalMode: () => void;
}

export function AuthScreen({
  statusText,
  loading,
  unauthorizedUid,
  pendingInvite,
  errorText,
  onGoogleSignIn,
  onEnterLocalMode,
}: AuthScreenProps) {
  const [copied, setCopied] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);

  const copyWithFallback = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to execCommand fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  };

  const handleCopyUid = async () => {
    if (!unauthorizedUid) return;
    if (await copyWithFallback(unauthorizedUid)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleCopyApprovalLink = async () => {
    if (!unauthorizedUid || !pendingInvite) return;
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('approveUid', unauthorizedUid);
    url.searchParams.set('approveEmail', pendingInvite.email);
    url.searchParams.set('approveName', pendingInvite.name);
    url.searchParams.set('approveRole', pendingInvite.role);
    if (await copyWithFallback(url.toString())) {
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2000);
    }
  };

  return (
    <div className="map-grid-bg flex min-h-screen w-full items-center justify-center p-6">
      <div className="glass-panel-strong w-full max-w-[440px] rounded-[28px] p-9 text-slate-900">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#6e7be2] text-white shadow-[0_8px_20px_rgba(110,123,226,0.28)]">
            <Map className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-extrabold tracking-tight">SHIORI Studio</span>
              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold tracking-wide text-sky-700">
                MAP EDITOR
              </span>
            </div>
            <p className="text-xs text-slate-500">地図のうえで、雑誌のように旅をしつらえる</p>
          </div>
        </div>

        <h1 className="text-[26px] font-bold leading-tight tracking-tight text-slate-800">
          旅の計画を、
          <br />
          もっと心地よく。
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          全画面の淡色マップとフロストガラスのしおりシートで、PCから日程・スポット・共有リンクまでひとつの画面で編集できます。
        </p>

        <div className="mt-6 rounded-2xl bg-slate-50/90 px-4 py-3 text-xs text-slate-600 ring-1 ring-slate-200/70">
          <div className="flex items-center gap-2 font-medium text-slate-700">
            <Sparkles className="h-3.5 w-3.5 text-sky-600" />
            <span>{statusText}</span>
          </div>
          {errorText && (
            <p className="mt-1.5 text-rose-600">{errorText}</p>
          )}
        </div>

        {pendingInvite && unauthorizedUid && (
          <div className="mt-4 rounded-2xl border border-[#d6cffb] bg-[#f4f2ff] p-4 text-xs text-[#3f326b]">
            <div className="flex items-center gap-1.5 font-bold">
              <MailCheck className="h-4 w-4 text-[#6e7be2]" />
              共同編集の招待が見つかりました！
            </div>
            <p className="mt-1.5 leading-relaxed text-[#584b86]">
              <strong>{pendingInvite.name}</strong>（{pendingInvite.email} / {pendingInvite.role}）宛の招待が確認できました。下の承認リンクをオーナーへ送って有効化してもらってください。
            </p>
            <button
              type="button"
              onClick={() => void handleCopyApprovalLink()}
              className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[#6e7be2] text-xs font-bold text-white transition hover:bg-[#5c6ad8]"
            >
              {inviteCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {inviteCopied ? '承認リンクをコピーしました！' : 'オーナー承認リンクをコピー'}
            </button>
          </div>
        )}

        {unauthorizedUid && !pendingInvite && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-xs text-amber-950">
            <p className="font-bold">管理者アカウントの登録が必要です</p>
            <p className="mt-1 leading-relaxed text-amber-800">
              Firestore の <code>admins</code> コレクションに以下の UID をドキュメントIDとして追加してください（<code>active: true</code>）。
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <code className="flex-1 truncate rounded-xl bg-white px-3 py-2 font-mono text-[11px] text-slate-800 ring-1 ring-amber-200">
                {unauthorizedUid}
              </code>
              <button
                type="button"
                onClick={handleCopyUid}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-amber-900 px-3 py-2 font-semibold text-white transition hover:bg-amber-800"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'コピー済' : 'コピー'}
              </button>
            </div>
          </div>
        )}

        <div className="mt-7 flex flex-col gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={onGoogleSignIn}
            className="flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-[#6e7be2] text-sm font-semibold text-white shadow-[0_8px_22px_rgba(110,123,226,0.28)] transition hover:bg-[#5c6ad8] disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" />
            Googleアカウントでログイン
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={onEnterLocalMode}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-white text-sm font-medium text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50"
          >
            <FolderOpen className="h-4 w-4 text-slate-500" />
            サンプル / 手元のJSONで試す（オフライン）
          </button>
        </div>

        <div className="mt-6 flex items-center justify-between border-t border-slate-200/70 pt-4 text-[11px] text-slate-400">
          <a href="../admin.html" className="hover:text-slate-700 hover:underline">
            従来の管理画面を開く
          </a>
          <a href="../" target="_blank" rel="noopener noreferrer" className="hover:text-slate-700 hover:underline">
            参加者画面 ↗
          </a>
        </div>
      </div>
    </div>
  );
}
