import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import api from "../api/axiosConfig";
import { AuthContext } from "./AuthContext";

export const WishlistContext = createContext();

export const WishlistProvider = ({ children }) => {
  const { userInfo } = useContext(AuthContext);
  const [ids, setIds] = useState(new Set());

  useEffect(() => {
    if (!userInfo) return setIds(new Set());
    api.get("/wishlist").then((r) => setIds(new Set(r.data.map((p) => p._id)))).catch(() => {});
  }, [userInfo]);

  // returns true on success; callers decide how to handle logged-out users
  const toggle = useCallback(
    async (productId) => {
      const has = ids.has(productId);
      const next = new Set(ids);
      has ? next.delete(productId) : next.add(productId);
      setIds(next); // optimistic
      try {
        has ? await api.delete(`/wishlist/${productId}`) : await api.post(`/wishlist/${productId}`);
        return true;
      } catch {
        setIds(ids); // roll back
        return false;
      }
    },
    [ids]
  );

  return <WishlistContext.Provider value={{ ids, toggle }}>{children}</WishlistContext.Provider>;
};
