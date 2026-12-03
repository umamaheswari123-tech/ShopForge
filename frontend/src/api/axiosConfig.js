import axios from "axios";
import { safeParse } from "../utils/format";

const api = axios.create({
  baseURL: (process.env.REACT_APP_API_URL || "http://localhost:5000/api").replace(/\/$/, ""),
  timeout: 30000, // free hosts can take a while to wake up
});

api.interceptors.request.use((config) => {
  const token = safeParse(localStorage.getItem("userInfo"), null)?.token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const cfg = err.config;
    const status = err.response?.status;

    // Free hosts sleep when idle: quietly retry safe (GET) requests while the server wakes up
    const wakingUp = !status || [502, 503, 504].includes(status);
    if (cfg && cfg.method === "get" && wakingUp && (cfg.__retries || 0) < 2) {
      cfg.__retries = (cfg.__retries || 0) + 1;
      await sleep(3000 * cfg.__retries);
      return api(cfg);
    }

    // Expired/invalid token on a protected call -> clear session and go to login
    const url = cfg?.url || "";
    if (status === 401 && !url.startsWith("/auth/")) {
      localStorage.removeItem("userInfo");
      if (window.location.pathname !== "/login") window.location.href = "/login";
    }
    return Promise.reject(err);
  }
);

export default api;
