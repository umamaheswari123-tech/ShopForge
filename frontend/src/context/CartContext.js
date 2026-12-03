import React, { createContext, useState, useEffect } from "react";
import { finalPrice, safeParse } from "../utils/format";

export const CartContext = createContext();

const MAX_QTY = 99;

export const CartProvider = ({ children }) => {
  const [cartItems, setCartItems] = useState(() => {
    const stored = safeParse(localStorage.getItem("cartItems"), []);
    return Array.isArray(stored) ? stored.filter((i) => i && i.productId && i.quantity > 0) : [];
  });

  useEffect(() => {
    try {
      localStorage.setItem("cartItems", JSON.stringify(cartItems));
    } catch {
      /* storage full/blocked - cart still works in memory */
    }
  }, [cartItems]);

  // returns { ok, message } so callers can show a toast
  const addToCart = (product, quantity = 1) => {
    if (!product || product.stock < 1) return { ok: false, message: "Out of stock" };
    let result = { ok: true };
    setCartItems((prev) => {
      const existing = prev.find((i) => i.productId === product._id);
      const cap = Math.min(product.stock, MAX_QTY);
      if (existing) {
        if (existing.quantity >= cap) {
          result = { ok: false, message: `Only ${cap} available` };
          return prev;
        }
        return prev.map((i) =>
          i.productId === product._id
            ? { ...i, stock: product.stock, quantity: Math.min(i.quantity + quantity, cap) }
            : i
        );
      }
      return [
        ...prev,
        {
          productId: product._id,
          name: product.name,
          image: product.imageUrl,
          price: finalPrice(product),
          stock: product.stock,
          quantity: Math.min(quantity, cap),
        },
      ];
    });
    return result;
  };

  const removeFromCart = (productId) => setCartItems((prev) => prev.filter((i) => i.productId !== productId));

  const updateQuantity = (productId, quantity) => {
    if (quantity < 1) return;
    setCartItems((prev) =>
      prev.map((i) =>
        i.productId === productId ? { ...i, quantity: Math.min(quantity, i.stock || MAX_QTY, MAX_QTY) } : i
      )
    );
  };

  const clearCart = () => setCartItems([]);

  const total = cartItems.reduce((s, i) => s + i.price * i.quantity, 0);
  const count = cartItems.reduce((s, i) => s + i.quantity, 0);

  return (
    <CartContext.Provider value={{ cartItems, addToCart, removeFromCart, updateQuantity, clearCart, total, count }}>
      {children}
    </CartContext.Provider>
  );
};
