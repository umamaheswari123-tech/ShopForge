import React, { useContext, useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import api from "../api/axiosConfig";
import { AuthContext } from "../context/AuthContext";
import { ToastContext } from "../context/ToastContext";
import Spinner from "../components/Spinner";
import ErrorState from "../components/ErrorState";
import SafeImage from "../components/SafeImage";
import OrderTimeline from "../components/OrderTimeline";
import ReturnModal from "../components/ReturnModal";
import useTitle from "../utils/useTitle";
import { errMsg, loadRazorpay, money } from "../utils/format";
import { formatDate, formatDateTime, reasonText, refundText, shortId, statusText } from "../utils/orders";

const MyOrders = () => {
  useTitle("My Orders");
  const { userInfo } = useContext(AuthContext);
  const { showToast } = useContext(ToastContext);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [returning, setReturning] = useState(null); // order being returned (modal)

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/orders/myorders");
      setOrders(data);
    } catch (err) {
      setError(errMsg(err, "Could not load orders"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const cancel = async (id) => {
    const paid = orders.find((o) => o._id === id)?.paidAt;
    if (!window.confirm(paid ? "Cancel this order? Your payment will be refunded." : "Cancel this order?")) return;
    try {
      const { data } = await api.put(`/orders/${id}/cancel`);
      showToast(data.refund ? "Order cancelled. Your refund has started." : "Order cancelled");
      load();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  const payNow = async (order) => {
    try {
      const [{ data: info }, Razorpay] = await Promise.all([api.get(`/orders/${order._id}/pay`), loadRazorpay()]);
      new Razorpay({
        key: info.keyId, amount: info.amount, currency: info.currency, order_id: info.orderId, name: "ShopForge",
        prefill: { name: order.shippingAddress?.fullName, email: userInfo?.email, contact: order.shippingAddress?.phone },
        handler: async (resp) => {
          try { await api.post(`/orders/${order._id}/verify`, resp); showToast("Payment successful"); } catch (e) { showToast(errMsg(e), "error"); }
          load();
        },
      }).open();
    } catch (err) {
      showToast(errMsg(err, "Could not start payment"), "error");
    }
  };

  if (loading) return <Spinner />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="orders-page">
      <h2>My Orders</h2>
      {orders.length === 0 && (
        <div className="state-box"><p>No orders yet.</p><Link to="/">Start shopping</Link></div>
      )}
      {orders.map((order) => (
        <div key={order._id} className="order-card">
          <div className="order-head">
            <span>Order #{shortId(order)}</span>
            <span className={`status status-${order.status}`}>{statusText(order.status)}</span>
          </div>
          <p className="muted">{formatDateTime(order.createdAt)} · {order.paymentMethod === "cod" ? "Cash on Delivery" : "Online"}</p>
          <OrderTimeline order={order} />
          {order.items.map((item, i) => (
            <div key={i} className="order-item">
              <SafeImage src={item.image} alt={item.name} className="cart-thumb" />
              <span>{item.name} × {item.quantity}</span>
              <span>{money(item.price * item.quantity)}</span>
            </div>
          ))}
          {order.shippingAddress && (
            <p className="muted">Ship to: {order.shippingAddress.fullName}, {order.shippingAddress.street}, {order.shippingAddress.city}, {order.shippingAddress.state} - {order.shippingAddress.pincode}</p>
          )}
          {order.returnRequest && (
            <div className={`notice notice-${order.returnRequest.status}`}>
              <strong>
                {order.returnRequest.status === "requested" && "Return requested. We are reviewing it."}
                {order.returnRequest.status === "approved" && "Return approved."}
                {order.returnRequest.status === "rejected" && "Return was not accepted."}
              </strong>
              <div>Reason: {reasonText(order.returnRequest.reason)}{order.returnRequest.comment && ` · "${order.returnRequest.comment}"`}</div>
              {order.returnRequest.adminNote && <div>Note from ShopForge: {order.returnRequest.adminNote}</div>}
            </div>
          )}
          {refundText(order) && <div className={`notice notice-refund-${order.refund.status}`}>{refundText(order)}</div>}
          {order.actions && order.actions.canReturn && order.actions.returnDeadline && (
            <p className="muted">Not happy with it? You can return this order until {formatDate(order.actions.returnDeadline)}.</p>
          )}
          {order.actions && order.status === "delivered" && !order.actions.canReturn && order.actions.returnBlockedReason && !order.returnRequest && (
            <p className="muted">{order.actions.returnBlockedReason}.</p>
          )}
          <div className="order-foot">
            <div>
              <strong>Total: {money(order.totalAmount)}</strong>
              {(order.discount > 0 || order.shippingFee > 0) && (
                <div className="muted">
                  {order.discount > 0 && `Coupon ${order.couponCode}: −${money(order.discount)} `}
                  {order.shippingFee > 0 && `Delivery: ${money(order.shippingFee)}`}
                </div>
              )}
            </div>
            <div className="order-actions">
              {order.status === "pending" && order.razorpayOrderId && <button onClick={() => payNow(order)}>Pay now</button>}
              <Link className="btn-link" to={`/invoice/${order._id}`}>Invoice</Link>
              {order.actions && order.actions.canReturn && (
                <button className="outline-btn" onClick={() => setReturning(order)}>Return order</button>
              )}
              {order.actions && order.actions.canCancel && (
                <button className="remove-btn" onClick={() => cancel(order._id)}>Cancel order</button>
              )}
            </div>
          </div>
        </div>
      ))}
      {returning && (
        <ReturnModal order={returning} onClose={() => setReturning(null)} onDone={() => { setReturning(null); load(); }} />
      )}
    </div>
  );
};

export default MyOrders;
