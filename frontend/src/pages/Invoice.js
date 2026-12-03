import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../api/axiosConfig";
import Spinner from "../components/Spinner";
import ErrorState from "../components/ErrorState";
import useTitle from "../utils/useTitle";
import { errMsg, money } from "../utils/format";
import { formatDate, refundText, shortId, statusText } from "../utils/orders";

const Invoice = () => {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState("");
  useTitle(order ? `Invoice ${shortId(order)}` : "Invoice");

  useEffect(() => {
    api.get(`/orders/${id}`).then((r) => setOrder(r.data)).catch((e) => setError(errMsg(e, "Could not load invoice")));
  }, [id]);

  if (error) return <ErrorState message={error} />;
  if (!order) return <Spinner />;
  const a = order.shippingAddress || {};

  return (
    <div className="invoice">
      <div className="invoice-actions no-print">
        <Link to="/orders">← Back to orders</Link>
        <button onClick={() => window.print()}>Print / Save as PDF</button>
      </div>
      <div className="invoice-head">
        <h2>ShopForge</h2>
        <div>
          <strong>Invoice #{shortId(order)}</strong>
          <div className="muted">{formatDate(order.createdAt)}</div>
          <div className="muted">Status: {statusText(order.status)}</div>
        </div>
      </div>
      <div className="invoice-parties">
        <div><strong>Billed / shipped to</strong><br />{a.fullName}<br />{a.street}<br />{a.city}, {a.state} - {a.pincode}<br />Phone: {a.phone}</div>
        <div><strong>Payment</strong><br />{order.paymentMethod === "cod" ? "Cash on Delivery" : "Online"}{order.paymentId ? <><br /><small>Ref: {order.paymentId}</small></> : null}</div>
      </div>
      <table className="admin-table">
        <thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead>
        <tbody>
          {order.items.map((i, n) => (
            <tr key={n}><td>{i.name}</td><td>{i.quantity}</td><td>{money(i.price)}</td><td>{money(i.price * i.quantity)}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="totals invoice-totals">
        <div><span>Subtotal</span><span>{money(order.subtotal || order.totalAmount)}</span></div>
        {order.discount > 0 && <div><span>Coupon ({order.couponCode})</span><span>−{money(order.discount)}</span></div>}
        <div><span>Delivery</span><span>{order.shippingFee > 0 ? money(order.shippingFee) : "FREE"}</span></div>
        <h3><span>Total</span><span>{money(order.totalAmount)}</span></h3>
        {order.refund && ["processed", "manual"].includes(order.refund.status) && (
          <div className="ok-text"><span>Refunded</span><span>−{money(order.refund.amount)}</span></div>
        )}
      </div>
      {refundText(order) && <p className="muted">{refundText(order)}.</p>}
      <p className="muted">Thank you for shopping with ShopForge.</p>
    </div>
  );
};

export default Invoice;
