import React, { useContext } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CartContext } from "../context/CartContext";
import { AuthContext } from "../context/AuthContext";
import SafeImage from "../components/SafeImage";
import useConfig, { shippingFor } from "../utils/useConfig";
import useTitle from "../utils/useTitle";
import { money } from "../utils/format";

const Cart = () => {
  useTitle("Your Cart");
  const { cartItems, removeFromCart, updateQuantity, total } = useContext(CartContext);
  const { userInfo } = useContext(AuthContext);
  const cfg = useConfig();
  const navigate = useNavigate();

  if (cartItems.length === 0) {
    return (
      <div className="state-box">
        <h2>Your cart is empty</h2>
        <Link to="/">Continue shopping</Link>
      </div>
    );
  }

  const shipping = shippingFor(total, cfg);
  const toFree = cfg.freeShippingAbove - total;

  return (
    <div className="cart-page">
      <h2>Your Cart</h2>
      {cartItems.map((item) => (
        <div key={item.productId} className="cart-item">
          <SafeImage src={item.image} alt={item.name} className="cart-thumb" />
          <Link to={`/product/${item.productId}`} className="cart-item-name">{item.name}</Link>
          <div className="qty-controls">
            <button onClick={() => updateQuantity(item.productId, item.quantity - 1)} aria-label="Decrease">−</button>
            <span>{item.quantity}</span>
            <button onClick={() => updateQuantity(item.productId, item.quantity + 1)}
              disabled={item.quantity >= (item.stock || 99)} aria-label="Increase">+</button>
          </div>
          <span className="line-total">{money(item.price * item.quantity)}</span>
          <button className="remove-btn" onClick={() => removeFromCart(item.productId)}>Remove</button>
        </div>
      ))}
      <div className="totals">
        <div><span>Subtotal</span><span>{money(total)}</span></div>
        <div><span>Delivery</span><span>{shipping === 0 ? "FREE" : money(shipping)}</span></div>
        {toFree > 0 && <p className="muted">Add {money(toFree)} more for free delivery</p>}
        <h3><span>Total</span><span>{money(total + shipping)}</span></h3>
      </div>
      <button onClick={() => navigate(userInfo ? "/checkout" : "/login", { state: { from: "/checkout" } })}>
        {userInfo ? "Proceed to Checkout" : "Login to Checkout"}
      </button>
    </div>
  );
};

export default Cart;
