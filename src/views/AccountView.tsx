"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Laptop, Palette, ShieldCheck, UserRound } from "lucide-react";
import { AuthenticatorForm } from "../components/AuthenticatorForm";
import { ThemeControls } from "../components/ThemeControls";
import { Notice } from "../components/Notice";
import { api, dateLabel, errorMessage, json } from "../lib/client";
import type { DeviceSession, Profile, SignedIn } from "../lib/types";
import { fieldClass, secondaryButton, solidButton } from "../lib/ui";

function browserName(userAgent: string) {
  if (/Edg\//.test(userAgent)) return "Microsoft Edge";
  if (/Chrome\//.test(userAgent)) return "Chrome";
  if (/Firefox\//.test(userAgent)) return "Firefox";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "Other browser or client";
}

export function AccountView({ account, onSessionChange, onSignedOut }: {
  account: SignedIn;
  onSessionChange: () => Promise<void>;
  onSignedOut: () => Promise<void>;
}) {
  const [name, setName] = useState(account.profile.name);
  const [bio, setBio] = useState(account.profile.bio);
  const [avatar, setAvatar] = useState<File | null>(null);
  const [profile, setProfile] = useState(account.profile);
  const [devices, setDevices] = useState<DeviceSession[]>([]);
  const [profileStatus, setProfileStatus] = useState<{ error: boolean; message: string } | null>(null);
  const [sessionsError, setSessionsError] = useState("");
  const [pendingProfile, setPendingProfile] = useState(false);
  const [pendingSession, setPendingSession] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);

  async function loadDevices() {
    try {
      setSessionsError("");
      setDevices((await api<{ devices: DeviceSession[] }>("/api/auth/sessions")).devices);
    } catch (cause) {
      setSessionsError(errorMessage(cause));
    }
  }

  useEffect(() => { void loadDevices(); }, [account.authenticator]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPendingProfile(true);
    setProfileStatus(null);
    try {
      const saved = await api<{ profile: Profile }>("/api/user/profile", json("PATCH", { name, bio }));
      setProfile(saved.profile);
      if (avatar) {
        const body = new FormData();
        body.set("avatar", avatar);
        const uploaded = await api<{ profile: Profile }>("/api/user/avatar", { method: "POST", body });
        setProfile(uploaded.profile);
        setAvatar(null);
        const file = form.querySelector<HTMLInputElement>('input[type="file"]');
        if (file) file.value = "";
      }
      await onSessionChange();
      setProfileStatus({ error: false, message: "Profile saved." });
    } catch (cause) {
      setProfileStatus({ error: true, message: errorMessage(cause) });
    } finally {
      setPendingProfile(false);
    }
  }

  async function revoke(id?: string) {
    setPendingSession(true);
    setSessionsError("");
    try {
      const result = await api<{ signedOut: boolean }>("/api/auth/sessions", json("POST", id ? { id } : { action: "all" }));
      if (result.signedOut) {
        await onSignedOut();
        return;
      }
      await loadDevices();
    } catch (cause) {
      setSessionsError(errorMessage(cause));
    } finally {
      setPendingSession(false);
      setConfirmAll(false);
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="ng-stagger mx-auto grid max-w-5xl gap-5 px-4 py-6 sm:px-7 xl:grid-cols-2">
        <section className="space-y-4 rounded-2xl border border-white/[0.08] bg-surface p-5">
          <h2 className="flex items-center gap-2 font-semibold"><UserRound size={18} className="text-indigo-300" /> Profile</h2>
          {profileStatus && <Notice tone={profileStatus.error ? "error" : "success"}>{profileStatus.message}</Notice>}
          <form className="space-y-4" onSubmit={saveProfile}>
            {profile.has_avatar && <img className="size-16 rounded-full object-cover" width={64} height={64}
              src={`/api/user/avatar?v=${encodeURIComponent(profile.updated_at)}`} alt="Your avatar" />}
            <label className="block text-sm text-zinc-200">Display name
              <input className={fieldClass} required value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
            </label>
            <p className="break-words text-sm text-zinc-400">{account.email}</p>
            <label className="block text-sm text-zinc-200">Bio
              <textarea className={fieldClass} rows={3} value={bio} maxLength={500} onChange={(event) => setBio(event.target.value)} />
            </label>
            <label className="block text-sm text-zinc-200">Avatar <span className="text-xs text-zinc-400">(PNG or JPG, up to 2 MB)</span>
              <input className={fieldClass} type="file" accept="image/png,image/jpeg" onChange={(event) => setAvatar(event.target.files?.[0] ?? null)} />
            </label>
            <button className={solidButton} type="submit" disabled={pendingProfile}>{pendingProfile ? "Saving…" : "Save profile"}</button>
          </form>
        </section>
        <div className="space-y-5">
          <section className="ng-glass space-y-4 rounded-2xl p-5">
            <h2 className="flex items-center gap-2 font-semibold"><Palette size={18} className="ng-accent-text" /> Appearance</h2>
            <ThemeControls />
          </section>
          <section className="space-y-4 rounded-2xl border border-white/[0.08] bg-surface p-5">
            <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck size={18} className="text-indigo-300" /> Two-factor authentication</h2>
            <AuthenticatorForm active={account.authenticator} remaining={account.recoveryCodesRemaining}
              onDone={() => void onSessionChange().catch((cause) => setSessionsError(errorMessage(cause)))} />
          </section>
          <section className="space-y-4 rounded-2xl border border-white/[0.08] bg-surface p-5">
            <h2 className="flex items-center gap-2 font-semibold"><Laptop size={18} className="text-indigo-300" /> Active sessions</h2>
            {sessionsError && <Notice tone="error">{sessionsError}</Notice>}
            <ul className="space-y-2">
              {devices.map((device) => <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 p-3">
                <div>
                  <p className="text-sm text-zinc-200">{browserName(device.device)}{device.current && <span className="ml-2 text-xs text-indigo-200">This device</span>}</p>
                  <p className="mt-1 text-xs text-zinc-400">Active {dateLabel(device.last_seen)}</p>
                </div>
                <button className={secondaryButton} disabled={pendingSession} onClick={() => void revoke(device.id)}>
                  {device.current ? "Sign out here" : "Revoke"}
                </button>
              </li>)}
            </ul>
            {confirmAll ? (
              <div className="flex flex-wrap gap-2">
                <button className={solidButton} disabled={pendingSession} onClick={() => void revoke()}>Confirm sign out on all devices</button>
                <button className={secondaryButton} disabled={pendingSession} onClick={() => setConfirmAll(false)}>Cancel</button>
              </div>
            ) : <button className={secondaryButton} disabled={pendingSession} onClick={() => setConfirmAll(true)}>Sign out on all devices</button>}
          </section>
        </div>
      </div>
    </div>
  );
}
