import { ArrowDown, ArrowRight, ChevronLeft, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AuthForm } from "./auth-form";
import type { AuthMode } from "./types";
import type { useAuthSession } from "./use-auth-session";

type AuthView = AuthMode | null;

export function LandingPage({
  auth,
}: Readonly<{ auth: ReturnType<typeof useAuthSession> }>) {
  const [authView, setAuthView] = useState<AuthView>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (authView) dialogRef.current?.showModal();
  }, [authView]);

  function openAuth(mode: AuthMode) {
    auth.clearMessage();
    setAuthView(mode);
  }

  return (
    <div className="landing">
      <section className="landing-hero">
        <div className="landing-backdrop" aria-hidden="true" />
        <header className="landing-nav">
          <a href="#top" className="landing-brand" aria-label="Sentinel home">
            <img src="/sentinel-mark.svg" alt="" />
            <span>
              sentinel<span>.</span>
            </span>
          </a>
          <nav aria-label="Main navigation">
            <a className="nav-how" href="#how-it-works">
              How it works
            </a>
            <button
              type="button"
              className="nav-signin"
              onClick={() => openAuth("sign-in")}
            >
              Sign in
            </button>
          </nav>
        </header>
        <div className="landing-hero-content" id="top">
          <div className="landing-label">
            <span /> YOUR MONEY, WITH CONTEXT
          </div>
          <h1>A little help looking after your money.</h1>
          <p>
            Sentinel investigates unusual charges, answers your money questions,
            and helps you take the next step. All in Telegram.
          </p>
          <button
            type="button"
            className="landing-cta"
            onClick={() => openAuth("sign-up")}
          >
            Get started <ArrowRight size={17} />
          </button>
          <span className="landing-cta-note">Right in your Telegram.</span>
        </div>
        <div className="conversation-preview">
          <div className="phone-shell">
            <div className="phone-top">
              <span className="phone-island" />
            </div>
            <div className="chat-header">
              <ChevronLeft size={19} />
              <img src="/sentinel-mark.svg" alt="" />
              <div>
                <strong>Sentinel</strong>
                <small>your financial companion</small>
              </div>
            </div>
            <div className="chat-body">
              <span className="chat-date">TODAY · EXAMPLE</span>
              <div className="bubble incoming">
                Hey, did you make a $200 purchase at Walmart today?
              </div>
              <div className="bubble outgoing">
                No, I don’t think that was me
              </div>
              <div className="bubble incoming">I’ll check what I can find.</div>
            </div>
            <div className="chat-input">
              <span>Message</span>
              <span>↑</span>
            </div>
          </div>
        </div>
        <a
          className="hero-scroll"
          href="#how-it-works"
          aria-label="Learn how Sentinel works"
        >
          <ArrowDown size={16} />
        </a>
      </section>
      <main>
        <section className="landing-story" id="how-it-works">
          <div className="story-header">
            <span className="section-overline">HOW SENTINEL HELPS</span>
            <h2>
              That charge you don’t recognize?
              <br />
              <em>Let’s figure it out.</em>
            </h2>
            <p>
              Sentinel connects the dots between your transactions, receipts,
              and plans, then brings the useful details to you in Telegram.
            </p>
          </div>
          <div className="story-grid">
            <article className="story-step">
              <span className="story-index">01</span>
              <h3>It notices.</h3>
              <p>
                A new transaction comes in. Sentinel checks whether anything
                about it needs a closer look.
              </p>
            </article>
            <article className="story-step">
              <span className="story-index">02</span>
              <h3>It looks into it.</h3>
              <p>
                A receipt in your inbox or a trip on your calendar might explain
                a charge. Sentinel can check the context you’ve connected.
              </p>
            </article>
            <article className="story-step">
              <span className="story-index">03</span>
              <h3>It helps you act.</h3>
              <p>
                Ask a follow-up, research the merchant, or get help drafting a
                message. You decide what happens next.
              </p>
            </article>
          </div>
        </section>
        <section className="landing-context">
          <div className="context-heading">
            <span className="section-overline">THE WHOLE PICTURE</span>
            <h2>
              Your accounts have the details.
              <br />
              <em>Sentinel brings them together.</em>
            </h2>
            <p>
              Connect what you want Sentinel to use. You can start with your
              bank and add context as you go.
            </p>
          </div>
          <div className="context-list">
            <div>
              <span>01</span>
              <strong>Bank accounts</strong>
              <small>Transactions and account activity</small>
            </div>
            <div>
              <span>02</span>
              <strong>Gmail</strong>
              <small>Receipts and order details</small>
            </div>
            <div>
              <span>03</span>
              <strong>Calendar</strong>
              <small>Trips, appointments, and plans</small>
            </div>
            <div>
              <span>04</span>
              <strong>Wallet</strong>
              <small>Context from purchases on your phone</small>
            </div>
          </div>
        </section>
        <section className="landing-questions">
          <div>
            <span className="section-overline">
              A CONVERSATION, NOT A DASHBOARD
            </span>
            <h2>Just ask.</h2>
            <p>
              From everyday spending to a charge you don’t recognize, Sentinel
              is there in Telegram.
            </p>
          </div>
          <div className="question-list">
            <p>“What was that charge for?”</p>
            <p>“How much did I spend this week?”</p>
            <p>“Can you help me look into this?”</p>
          </div>
        </section>
        <section className="landing-bottom">
          <img src="/sentinel-mark.svg" alt="" />
          <h2>Get started with Sentinel.</h2>
          <p>Connect your accounts. Talk to Sentinel in Telegram.</p>
          <button
            className="landing-cta"
            type="button"
            onClick={() => openAuth("sign-up")}
          >
            Get started <ArrowRight size={17} />
          </button>
        </section>
      </main>
      <footer className="landing-footer">
        <span>© Sentinel · In development</span>
        <span>Your conversations live in Telegram.</span>
        <button type="button" onClick={() => openAuth("sign-in")}>
          Sign in
        </button>
      </footer>
      {authView ? (
        <dialog
          ref={dialogRef}
          className="auth-dialog"
          aria-labelledby="auth-heading"
          onClose={() => setAuthView(null)}
        >
          <button
            className="auth-close"
            type="button"
            onClick={() => setAuthView(null)}
            aria-label="Close"
          >
            <X size={20} />
          </button>
          <img className="auth-mark" src="/sentinel-mark.svg" alt="" />
          <AuthForm auth={auth} initialMode={authView} />
          <p className="auth-note">Your conversations live in Telegram.</p>
        </dialog>
      ) : null}
    </div>
  );
}
