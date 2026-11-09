import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Building2,
  CalendarDays,
  ChevronDown,
  Link2,
  MessageCircle,
  Settings2,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { telegramQueryOptions } from "@/lib/setup-queries";
import { ActivityView } from "./activity-view";
import { BankSettings } from "./bank-settings";
import { GoogleIntegrations } from "./google-integrations";
import { TelegramSettings } from "./telegram-settings";
import { TimezoneSettings } from "./timezone-settings";
import type { AuthSession } from "./types";
import { WalletTelemetrySettings } from "./wallet-telemetry-settings";

type View =
  | "home"
  | "activity"
  | "connections"
  | "bank"
  | "wallet"
  | "telegram"
  | "settings";

export function SetupDashboard({
  session,
  signOut,
}: Readonly<{ session: AuthSession; signOut: () => Promise<void> }>) {
  const [view, setView] = useState<View>("home");
  const [today, setToday] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    setToday(
      new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      }).format(new Date()),
    );
  }, []);
  useEffect(() => {
    if (view !== "home") dialogRef.current?.showModal();
  }, [view]);
  const queryClient = useQueryClient();
  const telegram = useQuery(
    telegramQueryOptions(session.user.id, session.access_token),
  );
  const telegramConnected = telegram.data?.connected ?? false;
  const name = telegram.data?.firstName?.trim();

  async function handleSignOut() {
    await signOut();
    queryClient.removeQueries({ queryKey: ["setup", session.user.id] });
  }

  const title =
    view === "connections"
      ? "Connections"
      : view === "bank"
        ? "Bank"
        : view === "wallet"
          ? "Wallet"
          : view === "activity"
            ? "Activity"
            : view === "telegram"
              ? "Telegram"
              : "Settings";
  const panel =
    view !== "home" ? (
      <dialog
        ref={dialogRef}
        className="panel-page"
        aria-labelledby="panel-title"
        onClose={() => setView("home")}
      >
        <div className="panel-header">
          <button
            className="back-button"
            type="button"
            onClick={() => setView("home")}
            aria-label="Close panel"
          >
            <X size={19} />
          </button>
          <h1 id="panel-title">{title}</h1>
          <span aria-hidden="true" />
        </div>
        {view === "activity" ? (
          <div className="panel-body">
            <ActivityView
              token={session.access_token}
              userId={session.user.id}
            />
          </div>
        ) : view === "connections" ? (
          <div className="panel-body">
            <p className="panel-intro">
              Connect Gmail and Calendar so Sentinel can find useful context for
              your transactions.
            </p>
            <GoogleIntegrations session={session} />
          </div>
        ) : view === "bank" ? (
          <div className="panel-body">
            <p className="panel-intro">Manage your connected bank accounts.</p>
            <BankSettings session={session} />
          </div>
        ) : view === "wallet" ? (
          <div className="panel-body">
            <p className="panel-intro">Add context from Apple Wallet.</p>
            <WalletTelemetrySettings session={session} />
          </div>
        ) : view === "telegram" ? (
          <div className="panel-body">
            <div className="panel-icon">
              <MessageCircle size={25} />
            </div>
            <h2>Your direct line to Sentinel.</h2>
            <p className="panel-intro">
              Connect Telegram to ask questions and hear when something needs
              your attention.
            </p>
            <TelegramSettings session={session} />
          </div>
        ) : (
          <div className="panel-body">
            <div className="account-identity">
              <img className="account-avatar" src="/sentinel-mark.svg" alt="" />
              <strong>Your account</strong>
              <span>{session.user.email ?? "Sentinel"}</span>
            </div>
            <details className="profile-details">
              <summary>
                <CalendarDays size={18} /> Timezone & profile{" "}
                <ChevronDown size={17} />
              </summary>
              <TimezoneSettings session={session} />
            </details>
            <button
              type="button"
              className="logout-button"
              onClick={() => void handleSignOut()}
            >
              Sign out <ArrowUpRight size={16} />
            </button>
          </div>
        )}
      </dialog>
    ) : null;

  return (
    <main className="home-screen">
      <header className="home-header">
        <img src="/sentinel-mark.svg" alt="Sentinel" />
        <span>{today}</span>
        <button
          type="button"
          className="home-profile"
          aria-label="Settings"
          onClick={() => setView("settings")}
        >
          <Settings2 size={19} />
        </button>
      </header>
      <div className="home-art" aria-hidden="true">
        <img src="/sentinel-vignette.jpg" alt="" />
      </div>
      <div className="home-content">
        <h1>{name ? `Good to see you, ${name}` : "Good to see you"}</h1>
        <p>Sentinel is here for you</p>
        <div className="home-actions">
          <button
            className="action-tile"
            type="button"
            onClick={() => setView("activity")}
          >
            <Activity size={22} />
            <span>Activity</span>
          </button>
          <button
            className="action-tile"
            type="button"
            onClick={() => setView("connections")}
          >
            <Link2 size={22} />
            <span>Connections</span>
          </button>
          <button
            className="action-tile"
            type="button"
            onClick={() => setView("telegram")}
          >
            <MessageCircle size={22} />
            <span>{telegramConnected ? "Telegram" : "Connect Telegram"}</span>
          </button>
          <button
            className="action-tile"
            type="button"
            onClick={() => setView("bank")}
          >
            <Building2 size={22} />
            <span>Bank</span>
          </button>
          <button
            className="action-tile"
            type="button"
            onClick={() => setView("wallet")}
          >
            <Wallet size={22} />
            <span>Wallet</span>
          </button>
          <button
            className="action-tile"
            type="button"
            onClick={() => setView("settings")}
          >
            <Settings2 size={22} />
            <span>Settings</span>
          </button>
        </div>
      </div>
      {panel}
    </main>
  );
}
