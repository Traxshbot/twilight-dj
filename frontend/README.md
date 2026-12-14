# Production frontend output

The React/Vite source lives in the project root. `npm run build` writes the
single-server static bundle into `frontend/dist`, which FastAPI serves at `/`.

From this directory, the convenience command is:

```powershell
npm run build
```

It delegates to the root package and refreshes `frontend/dist`.
