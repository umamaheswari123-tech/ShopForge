import { useEffect, useState } from "react";
import api from "../api/axiosConfig";

let cached = null;
const DEFAULT = { paymentGateway: "demo", freeShippingAbove: 499, shippingFee: 49, returnWindowDays: 7 };

// Store settings from the server (payment mode, shipping rules). Falls back to defaults if the call fails.
export default function useConfig() {
  const [config, setConfig] = useState(cached || DEFAULT);
  useEffect(() => {
    if (cached) return;
    api.get("/config").then((r) => { cached = r.data; setConfig(r.data); }).catch(() => {});
  }, []);
  return config;
}

export const shippingFor = (amount, cfg) => (amount <= 0 || amount >= cfg.freeShippingAbove ? 0 : cfg.shippingFee);
