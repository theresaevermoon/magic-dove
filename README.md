# Magic Dove

Magic Dove is a responsive chat application with a FastAPI backend, PostgreSQL
storage, cookie-based sessions, and WebSocket message delivery.

## Run locally on Windows

Requirements: Python 3.12 or newer and PostgreSQL. Create a PostgreSQL role and
database named `magic_dove` (UTF-8). The example configuration uses port `5433`;
change it if your PostgreSQL server listens on another port.

1. Copy the environment template and set the database password in `.env`:

   ```powershell
   Copy-Item .env.example .env
   ```

   URL-encode special characters in the password used in the database URL. Keep
   `.env` private; it is excluded from Git.

2. Create and install the Python environment:

   ```powershell
   py -3.12 -m venv .venv312
   .\.venv312\Scripts\python.exe -m pip install -r requirements-dev.txt
   ```

3. Start the server from the project directory:

   ```powershell
   .\.venv312\Scripts\python.exe -m uvicorn server.main:app --host 127.0.0.1 --port 8000
   ```

   The app creates missing database tables on startup. Open
   <http://127.0.0.1:8000>.

4. Run the backend API tests:

   ```powershell
   .\.venv312\Scripts\python.exe -m pytest tests\test_backend_api.py -q
   ```

## Implemented and unavailable features

Registration/login, profile editing, account search, direct and group chats,
message persistence, WebSocket delivery, statuses, chat preferences, and
privacy controls use the backend. Voice/video calls, end-to-end encryption,
communities, chat backups/history deletion, device-session management, and
storage cleanup are not implemented yet; the UI identifies these as unavailable.

This project is intended for local development. Use HTTPS and a production
deployment configuration before exposing it to a network.
