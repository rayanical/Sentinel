# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People who want help understanding their financial activity and noticing potentially suspicious transactions. The initial audience is a local, single-user demo; public multi-user operation is a longer-term goal.

## Product Purpose

Sentinel is a personal financial agent that helps users understand their money, notices activity that may deserve attention, investigates using available context, and helps them decide what to do. Success for the initial demonstration is a coherent journey from account setup to a useful Telegram investigation and natural follow-up.

## Positioning

Sentinel connects financial transactions with context the user chooses to provide, such as email receipts, calendar events, and Wallet observations. It reasons through possible explanations and can help prepare a next step, rather than only displaying alerts or account balances.

## Operating Context

Telegram is the primary conversation surface. The web app introduces Sentinel and provides account creation, connections, settings, and setup. The demo uses Plaid Sandbox, local services, and simulated activity where needed. A new user may arrive before any accounts or services are connected.

## Capabilities and Constraints

The existing product connects Plaid, Telegram, Gmail, Calendar, and optional Wallet observations. It can investigate transactions, use public research, maintain user-scoped memory, and assist with drafting a message. Proactive work and some integrations require local configuration; real-device Wallet behavior is not yet fully verified. Never suggest an external message, dispute, or financial action is sent or performed automatically. Illustrative conversations must be identifiable as examples.

Keep the current app architecture and account flows. Preserve functional controls, user data boundaries, and honest connection status. The site is not a replacement chat interface.

## Brand Commitments

The name is Sentinel. The voice is casual, direct, protective, specific, and calm. Poke is a reference for polished interaction, cohesive visual experience, and an immersive full-background landing page. Do not copy its beach artwork or identity. The user wants Sentinel to feel distinctive, credible, enticing, and unlike generic AI-generated marketing.

## Evidence on Hand

The repository contains a functional demo, a local demo account, and a transaction launcher. The account and seeded scenarios are not yet a polished public case study. Do not invent customers, testimonials, financial results, pricing, guarantees, or production readiness.

## Product Principles

- Lead with useful, specific help rather than abstract promises.
- Provide context and let the user decide what happens next.
- Make the product understandable before asking for account connections.
- Be clear about available capabilities and setup requirements.
- Preserve the continuity between an alert and its Telegram follow-up.
