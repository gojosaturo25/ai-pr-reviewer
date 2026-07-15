# AI PR Reviewer 🤖

An AI-powered pull request review bot that automatically reviews GitHub PRs using a multi-agent pipeline built with LangGraph and Groq (Llama 3). It posts inline review comments and a summary directly on your pull requests.

[![CI/CD](https://github.com/YOUR_USERNAME/ai-pr-reviewer/actions/workflows/ci.yml/badge.svg)](https://github.com/YOUR_USERNAME/ai-pr-reviewer/actions)

## Demo

The bot reviews a PR containing intentionally vulnerable sample code (`badcode.py`) and flags each issue with inline comments — both **convention** issues and **security** issues:

*(Test PR using deliberately vulnerable sample code to demonstrate detection coverage)*

![Hardcoded password and insecure auth flagged](docs/screenshots/review-1.png)

![shell=True and missing error handling flagged](docs/screenshots/review-2.png)

![Command injection vulnerability flagged](docs/screenshots/review-3.png)

In this example PR, the bot caught:
- 🔴 A hardcoded password stored in plaintext
- 🔴 An authentication function with no real identity verification
- 🔴 A command injection vulnerability via `subprocess` with `shell=True`
- 🟡 Missing error handling around external requests

## Architecture

```mermaid
graph TB
    subgraph GitHub
        GH["Pull Request"]
        WH["Webhook Event"]
        GH --> WH
    end

    subgraph "AI PR Reviewer"
        EXP["Express Server"]
        WH -->|"PR opened/updated"| EXP

        subgraph "Queue - Redis + BullMQ"
            Q["Review Queue"]
            W["Worker"]
        end
        EXP -->|Enqueue| Q
        Q -->|Dequeue| W

        subgraph "LangGraph Pipeline"
            DA["1. Diff Analyzer"]
            CC["2. Convention Checker"]
            RS["3. Risk Scanner"]
            CMC["4. Comment Composer"]
        end
        W --> DA
        DA --> CC
        CC --> RS
        RS --> CMC

        subgraph "Data"
            QD["Qdrant - Embeddings"]
            MG["MongoDB - Reviews"]
        end
        CC -->|"Similar code?"| QD
        CMC -->|Save| MG
    end
    CMC -->|"Post Review"| GH
```

## How It Works

1. **A PR is opened** on a repo where the GitHub App is installed
2. **Webhook fires** → Express server receives the event and enqueues a job
3. **BullMQ worker** picks up the job and runs the review pipeline:
   - **Diff Analyzer** — Parses the diff, classifies the change type
   - **Convention Checker** — Queries Qdrant for similar code, checks conventions
   - **Risk Scanner** — Flags bugs, security issues, missing error handling
   - **Comment Composer** — Writes clear, helpful review comments
4. **Review is posted** as inline comments + summary on the PR

## Tech Stack

| Component | Technology |
|-----------|------------|
| Backend | Node.js + Express.js |
| AI Orchestration | LangGraph + Groq |
| Vector DB | Qdrant |
| Job Queue | Redis + BullMQ |
| Database | MongoDB |
| GitHub Integration | GitHub App + Octokit.js |
| Containerization | Docker + docker-compose |
| CI/CD | GitHub Actions |
| Logging | Winston |
| Validation | Zod |

## Quick Start

### Prerequisites

- Node.js 20+
- Docker & Docker Compose
- A GitHub account (to register the GitHub App)
- A Groq API key

### 1. Clone & Install

```bash
git clone https://github.com/YOUR_USERNAME/ai-pr-reviewer.git
cd ai-pr-reviewer
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your API keys (see below for GitHub App setup)
```

### 3. Start Services

```bash
# Start Redis, MongoDB, and Qdrant via Docker
docker-compose up -d mongo redis qdrant

# Start the application
npm run dev
```

Or start everything with Docker:

```bash
docker-compose up --build
```

### 4. Verify

```bash
curl http://localhost:3000/health
```

## GitHub App Setup

Register a new GitHub App at [github.com/settings/apps/new](https://github.com/settings/apps/new):

### Settings

| Setting | Value |
|---------|-------|
| **App name** | AI PR Reviewer (or your choice) |
| **Homepage URL** | Your deployment URL |
| **Webhook URL** | `https://your-domain.com/api/webhooks/github` |
| **Webhook secret** | Generate a strong secret, save to `GITHUB_WEBHOOK_SECRET` |

### Permissions

| Permission | Access |
|-----------|--------|
| **Pull requests** | Read & Write |
| **Contents** | Read-only |
| **Metadata** | Read-only |

### Events

Subscribe to:
- ✅ **Pull request**

### After Registration

1. Note the **App ID** → save to `GITHUB_APP_ID`
2. Generate a **private key** → base64 encode it and save to `GITHUB_APP_PRIVATE_KEY`:
   ```bash
   cat your-app.private-key.pem | base64 | tr -d '\n'
   ```
3. Install the app on your target repositories

### Local Development with smee.io

For testing webhooks locally:

```bash
# 1. Go to https://smee.io and create a new channel
# 2. Set the channel URL as your GitHub App's webhook URL
# 3. Run the smee client to forward events to your local server:
npx smee-client --url https://smee.io/YOUR_CHANNEL --port 3000 --path /api/webhooks/github
```

## Indexing a Repository

Before the Convention Checker can work, you need to index the target repo's codebase:

```bash
# Index a public repo
node scripts/indexRepo.js --repo owner/repo-name --branch main

# Index a specific repo with a custom URL
node scripts/indexRepo.js --repo owner/repo --url https://github.com/owner/repo.git
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health check (all services) |
| `POST` | `/api/webhooks/github` | GitHub webhook receiver |
| `GET` | `/api/reviews` | List past reviews (paginated) |
| `GET` | `/api/reviews/:id` | Get review details |
| `GET` | `/api/reviews/:id/logs` | Get agent logs for a review |
| `GET` | `/api/stats` | Aggregate statistics |

## Project Structure

```
ai-pr-reviewer/
├── docs/
│   └── screenshots/      # README demo screenshots
├── src/
│   ├── agents/           # LangGraph multi-agent pipeline
│   │   ├── graph.js      # Graph definition & runner
│   │   ├── state.js      # Shared state schema
│   │   ├── nodes/        # Agent implementations
│   │   └── prompts/      # Agent prompt templates
│   ├── config/           # Database & service connections
│   ├── embeddings/       # Code chunking & vector storage
│   ├── github/           # GitHub App integration
│   ├── models/           # MongoDB schemas
│   ├── queue/            # BullMQ job processing
│   ├── server/           # Express app & middleware
│   └── utils/            # Logging, retry, validation
├── tests/                # Jest test suites
├── scripts/              # CLI utilities
├── docker-compose.yml    # Local development stack
├── Dockerfile            # Production container
└── .github/workflows/    # CI/CD pipeline
```

## Testing

```bash
# Run all tests
npm test

# Run with coverage
npm run test:coverage

# Run specific test file
npx jest tests/unit/diffParser.test.js
```

## Deployment to Railway

1. Create a new project on [Railway](https://railway.app)
2. Add services: **MongoDB**, **Redis**, **Qdrant** (via Docker image)
3. Connect your GitHub repo for automatic deploys
4. Set environment variables in Railway dashboard
5. Set the start command to `node src/index.js`
6. Add a `RAILWAY_TOKEN` secret to your GitHub repo for CI/CD deploys

## Environment Variables

See [.env.example](.env.example) for all required variables.

| Variable | Required | Description |
|----------|----------|-------------|
| `GITHUB_APP_ID` | ✅ | GitHub App ID |
| `GITHUB_APP_PRIVATE_KEY` | ✅ | Base64-encoded private key |
| `GITHUB_WEBHOOK_SECRET` | ✅ | Webhook signature secret |
| `GROQ_API_KEY` | ✅ | Groq API key |
| `MONGODB_URI` | ✅ | MongoDB connection string |
| `REDIS_HOST` | ✅ | Redis hostname |
| `VOYAGEAI_API_KEY` | ❌ | For production-quality code embeddings |
| `QDRANT_URL` | ❌ | Defaults to localhost:6333 |

## License

MIT
