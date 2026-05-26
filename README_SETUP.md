# Polymarket Copy Trading v2 — Setup Guide

## Requirements
- Node.js 18+ (https://nodejs.org)
- Phantom Wallet with an EVM/Polygon Polymarket account and pUSD/USDC on Polygon

---

## 1. Clone / Copy the project folder to your machine

---

## 2. Configure environment variables

Copy the example env file and fill in your values:
```bash
cp .env.example .env
```

Key variables to set in `.env`:
```
PRIVATE_KEY=your_wallet_private_key_here
CHAIN_ID=137
WALLET_PROVIDER=phantom
SIGNATURE_TYPE=3
```

---

## 3. Install backend dependencies

Open a terminal in the project root folder:
```bash
npm install
```

---

## 4. Install web dashboard dependencies

```bash
cd web
npm install
cd ..
```

---

## 5. Start the backend API

In the project root:
```bash
npm run dashboard
```

This starts the API server on **http://localhost:3001**

---

## 6. Start the web dashboard

In a second terminal, from the `web/` folder:
```bash
cd web
npm run dev
```

This starts the dashboard on **http://localhost:3000**

---

## 7. Open the dashboard

Go to **http://localhost:3000** in your browser.

---

## 8. Create your first account

1. Click **Accounts** in the sidebar
2. Click **New Account**
3. Set mode to **Paper** to test without real money
4. Add the wallet addresses you want to copy-trade
5. Configure the strategy (order sizes) under **Strategy**

---

## Project Structure

```
Archive/
├── src/
│   ├── db/           # SQLite database layer
│   ├── core/         # Strategy, PnL, Trade engines
│   ├── services/     # Paper + Real trading services
│   ├── api/          # REST routes + WebSocket server
│   └── index.ts      # Original WebSocket bot (still works)
├── web/              # Next.js dashboard
│   ├── app/          # Pages: overview, accounts, trades, strategy, paper
│   ├── components/   # Sidebar, charts, tables
│   └── lib/          # API client, WebSocket hook, types
├── data/             # SQLite database files (auto-created)
└── package.json
```

## Available scripts (project root)

| Command | Description |
|---|---|
| `npm run dashboard` | Start the API + WebSocket server (port 3001) |
| `npm start` | Start the original WebSocket copy-trade bot |
| `npm run api` | Start the API polling copy-trade bot |

## Dashboard pages

| Page | URL | Description |
|---|---|---|
| Overview | / | Portfolio stats, PnL chart, live feed |
| Accounts | /accounts | Manage copy-trade accounts |
| Trades | /trades | Trade history with filters |
| Strategy | /strategy | Configure order sizing rules |
| Paper Trading | /paper | Simulated account positions |
