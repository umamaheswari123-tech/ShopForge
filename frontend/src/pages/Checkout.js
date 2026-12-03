import React, { useContext, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../api/axiosConfig";
import { CartContext } from "../context/CartContext";
import { AuthContext } from "../context/AuthContext";
import { ToastContext } from "../context/ToastContext";
import useConfig, { shippingFor } from "../utils/useConfig";
import useTitle from "../utils/useTitle";
import { errMsg, loadRazorpay, money, safeParse } from "../utils/format";
import { checkoutSignature, keyForCheckout } from "../utils/orders";

const empty = { fullName: "", phone: "", street: "", city: "", state: "", pincode: "" };

const Checkout = () => {
  useTitle("Checkout");
  const { cartItems, total, clearCart } = useContext(CartContext);
  const { userInfo } = useContext(AuthContext);
  const { showToast } = useContext(ToastContext);
  const cfg = useConfig();
  const [address, setAddress] = useState(() => ({ ...empty, fullName: userInfo?.name || "", ...safeParse(localStorage.getItem("shipAddr"), {}) }));
  const [payment, setPayment] = useState("cod");
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState(null); // { code, discount, description }
  const [couponMsg, setCouponMsg] = useState("");
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const idem = useRef({}); // { sig, key } - same key while the order is unchanged, so a retry can never double-order

  if (cartItems.length === 0) {
    return (
      <div className="state-box">
        <h2>Your cart is empty</h2>
        <Link to="/">Continue shopping</Link>
      </div>
    );
  }

  const discount = coupon ? Math.min(coupon.discount, total) : 0;
  const shipping = shippingFor(total - discount, cfg);
  const grand = total - discount + shipping;
  const set = (k) => (e) => setAddress({ ...address, [k]: e.target.value });

  const applyCoupon = async () => {
    setCouponMsg("");
    if (!couponInput.trim()) return;
    try {
      const { data } = await api.post("/coupons/validate", { code: couponInput.trim(), subtotal: total });
      setCoupon(data);
      setCouponMsg(`${data.code} applied: ${data.description}`);
    } catch (err) {
      setCoupon(null);
      setCouponMsg(errMsg(err, "Could not apply coupon"));
    }
  };

  const finish = (msg) => {
    clearCart();
    showToast(msg);
    navigate("/orders");
  };

  const payWithRazorpay = async (order) => {
    const Razorpay = await loadRazorpay();
    return new Promise((resolve) => {
      const rzp = new Razorpay({
        key: order.razorpay.keyId,
        amount: order.razorpay.amount,
        currency: order.razorpay.currency,
        order_id: order.razorpay.orderId,
        name: "ShopForge",
        description: `Order #${order._id.slice(-8).toUpperCase()}`,
        prefill: { name: address.fullName, email: userInfo?.email, contact: address.phone },
        handler: async (resp) => {
          try {
            await api.post(`/orders/${order._id}/verify`, resp);
            resolve("paid");
          } catch (err) {
            resolve("verify-failed");
          }
        },
        modal: { ondismiss: () => resolve("dismissed") },
      });
      rzp.on("payment.failed", () => resolve("failed"));
      rzp.open();
    });
  };

  const handlePlaceOrder = async (e) => {
    e.preventDefault();
    if (placing) return; // blocks double-click double orders
    setPlacing(true);
    setError("");
    try {
      const items = cartItems.map((i) => ({ productId: i.productId, quantity: i.quantity }));
      const key = keyForCheckout(idem.current, checkoutSignature({ items, address, payment, coupon: coupon?.code }));
      const { data: order } = await api.post(
        "/orders",
        { items, shippingAddress: address, paymentMethod: payment, couponCode: coupon?.code },
        { headers: { "Idempotency-Key": key } }
      );
      try { localStorage.setItem("shipAddr", JSON.stringify(address)); } catch { /* ignore */ }

      if (order.razorpay) {
        const result = await payWithRazorpay(order);
        if (result === "paid") return finish("Payment successful. Order placed!");
        clearCart();
        showToast(
          result === "verify-failed"
            ? "We could not confirm your payment yet. If money was deducted, it will be reflected in My Orders shortly."
            : "Payment not completed. You can pay or cancel from My Orders.",
          "error"
        );
        return navigate("/orders");
      }
      finish("Order placed successfully!");
    } catch (err) {
      setError(errMsg(err, "Order failed"));
      setPlacing(false);
    }
  };

  return (
    <div className="checkout-page">
      <h2>Checkout</h2>
      {error && <p className="error">{error}</p>}
      <form onSubmit={handlePlaceOrder} className="checkout-grid">
        <div className="address-form">
          <h3>Shipping address</h3>
          <input placeholder="Full name" value={address.fullName} onChange={set("fullName")} required maxLength={80} />
          <input placeholder="Phone (10 digits)" value={address.phone} onChange={set("phone")} required
            inputMode="numeric" pattern="\d{10}" title="10 digit phone number" />
          <input placeholder="Street / house no." value={address.street} onChange={set("street")} required maxLength={200} />
          <div className="row">
            <input placeholder="City" value={address.city} onChange={set("city")} required maxLength={60} />
            <input placeholder="State" value={address.state} onChange={set("state")} required maxLength={60} />
          </div>
          <input placeholder="Pincode (6 digits)" value={address.pincode} onChange={set("pincode")} required
            inputMode="numeric" pattern="\d{6}" title="6 digit pincode" />

          <h3>Payment</h3>
          <label className="radio"><input type="radio" checked={payment === "cod"} onChange={() => setPayment("cod")} /> Cash on Delivery</label>
          <label className="radio"><input type="radio" checked={payment === "online"} onChange={() => setPayment("online")} />
            {cfg.paymentGateway === "razorpay" ? " Pay online (UPI / Card / Netbanking)" : " Online payment (demo - no real charge)"}
          </label>
        </div>

        <div className="checkout-summary">
          <h3>Order summary</h3>
          {cartItems.map((item) => (
            <div key={item.productId} className="summary-line">
              <span>{item.name} × {item.quantity}</span>
              <span>{money(item.price * item.quantity)}</span>
            </div>
          ))}
          <div className="coupon-box">
            <input placeholder="Coupon code" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} maxLength={30} />
            <button type="button" className="outline-btn" onClick={applyCoupon}>Apply</button>
          </div>
          {couponMsg && <p className={coupon ? "ok-text" : "error"}>{couponMsg}</p>}
          <div className="summary-line"><span>Subtotal</span><span>{money(total)}</span></div>
          {discount > 0 && <div className="summary-line ok-text"><span>Coupon discount</span><span>−{money(discount)}</span></div>}
          <div className="summary-line"><span>Delivery</span><span>{shipping === 0 ? "FREE" : money(shipping)}</span></div>
          <h3 className="grand"><span>Total</span><span>{money(grand)}</span></h3>
          <button type="submit" disabled={placing}>{placing ? "Please wait..." : payment === "online" && cfg.paymentGateway === "razorpay" ? "Pay & Place Order" : "Place Order"}</button>
        </div>
      </form>
    </div>
  );
};

export default Checkout;
