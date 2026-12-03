import React, { useContext, useMemo, useState } from "react";
import api from "../api/axiosConfig";
import { ToastContext } from "../context/ToastContext";
import Modal from "./Modal";
import { errMsg, money } from "../utils/format";
import { formatDate, reasonText, refundText, shortId, statusText } from "../utils/orders";

const FILTERS = ["all", "pending", "paid", "shipped", "delivered", "return_requested", "returned", "cancelled"];
const NEXT_LABEL = { shipped: "Mark shipped", delivered: "Mark delivered", cancelled: "Cancel order" };

// Approve / reject a customer's return request
const ReturnReview = ({ order, onClose, onDone }) => {
  const { showToast } = useContext(ToastContext);
  const max = order.totalAmount;
  const [amount, setAmount] = useState(String(order.actions.defaultReturnRefund));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rr = order.returnRequest;

  const send = async (action) => {
    if (busy) return;
    setError("");
    if (action === "reject" && !note.trim()) return setError("Write a short note so the customer knows why");
    const n = Number(amount);
    if (action === "approve" && (!Number.isFinite(n) || n <= 0 || n > max)) return setError(`Refund must be between ₹1 and ${money(max)}`);
    setBusy(true);
    try {
      const { data } = await api.put(`/orders/${order._id}/return`, { action, adminNote: note.trim(), refundAmount: action === "approve" ? n : undefined });
      showToast(action === "reject" ? "Return rejected" : data.refund && data.refund.status === "failed" ? "Approved, but the refund failed. Retry it from the order." : "Return approved and refund started");
      onDone();
    } catch (err) {
      setError(errMsg(err, "Could not update the return"));
      setBusy(false);
    }
  };

  return (
    <Modal title={`Return #${shortId(order)}`} onClose={onClose}>
      <div className="modal-form">
        <p><strong>{reasonText(rr.reason)}</strong>{rr.comment && <><br />"{rr.comment}"</>}</p>
        <p className="muted">
          {order.items.map((i) => `${i.name} × ${i.quantity}`).join(", ")}<br />
          Paid {money(order.totalAmount)} · {order.paymentMethod === "cod" ? "Cash on Delivery (you pay the refund back manually)" : "Online (refunded to the customer's payment method)"}
        </p>
        <label>
          Refund amount (₹)
          <input type="number" min="1" max={max} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          Note to customer {" "}<small>(required if you reject)</small>
          <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={() => send("approve")}>Approve & refund</button>
          <button type="button" className="remove-btn" disabled={busy} onClick={() => send("reject")}>Reject</button>
        </div>
      </div>
    </Modal>
  );
};

const AdminOrders = ({ orders, reload }) => {
  const { showToast } = useContext(ToastContext);
  const [filter, setFilter] = useState("all");
  const [reviewing, setReviewing] = useState(null);
  const [busyId, setBusyId] = useState("");

  const counts = useMemo(() => {
    const c = { all: orders.length };
    orders.forEach((o) => { c[o.status] = (c[o.status] || 0) + 1; });
    return c;
  }, [orders]);
  const shown = filter === "all" ? orders : orders.filter((o) => o.status === filter);

  const run = async (id, fn, okMsg) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await fn();
      showToast(okMsg);
    } catch (err) {
      showToast(errMsg(err), "error");
    } finally {
      setBusyId("");
      reload();
    }
  };
  const move = (o, status) => {
    if (status === "cancelled" && !window.confirm(o.paidAt ? "Cancel this order and refund the customer?" : "Cancel this order?")) return;
    run(o._id, () => api.put(`/orders/${o._id}/status`, { status }), status === "cancelled" ? "Order cancelled" : "Order updated");
  };
  const refundAction = (o) => {
    if (o.refund.status === "manual" && !window.confirm(`Confirm you have paid ${money(o.refund.amount)} back to the customer?`)) return;
    run(o._id, () => api.post(`/orders/${o._id}/refund`), o.refund.status === "manual" ? "Marked as paid out" : "Refund retried");
  };

  return (
    <>
      <div className="chips" role="tablist" aria-label="Filter orders">
        {FILTERS.map((f) => (
          <button key={f} type="button" className={filter === f ? "chip active" : "chip"} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : statusText(f)} <span>{counts[f] || 0}</span>
          </button>
        ))}
      </div>
      <div className="table-wrap">
        <table className="admin-table">
          <thead><tr><th>Order</th><th>Customer / ship to</th><th>Items</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan="6">No orders here.</td></tr>}
            {shown.map((o) => {
              const a = o.actions || {};
              return (
                <tr key={o._id}>
                  <td>#{shortId(o)}<br /><small>{formatDate(o.createdAt)}</small><br /><small>{o.paymentMethod === "cod" ? "COD" : "Online"}</small></td>
                  <td>
                    {o.user?.name || "Deleted user"}<br /><small>{o.user?.email}</small>
                    {o.shippingAddress && <><br /><small>{o.shippingAddress.street}, {o.shippingAddress.city} - {o.shippingAddress.pincode} · {o.shippingAddress.phone}</small></>}
                  </td>
                  <td>{o.items.map((i) => `${i.name} × ${i.quantity}`).join(", ")}</td>
                  <td>{money(o.totalAmount)}</td>
                  <td>
                    <span className={`status status-${o.status}`}>{statusText(o.status)}</span>
                    {o.returnRequest && <><br /><small>Return: {o.returnRequest.status}</small></>}
                    {o.refund && <><br /><small className={o.refund.status === "failed" ? "low" : ""}>{refundText(o)}</small></>}
                    {o.refund && o.refund.status === "failed" && o.refund.error && <><br /><small>{o.refund.error}</small></>}
                  </td>
                  <td>
                    <div className="row-actions">
                      {(a.nextStatuses || []).map((s) => (
                        <button key={s} type="button" className={s === "cancelled" ? "remove-btn" : ""} disabled={busyId === o._id} onClick={() => move(o, s)}>{NEXT_LABEL[s]}</button>
                      ))}
                      {a.canResolveReturn && <button type="button" onClick={() => setReviewing(o)}>Review return</button>}
                      {a.canRetryRefund && <button type="button" disabled={busyId === o._id} onClick={() => refundAction(o)}>Retry refund</button>}
                      {a.canMarkRefundPaid && <button type="button" className="outline-btn" disabled={busyId === o._id} onClick={() => refundAction(o)}>Mark refund paid</button>}
                      {!(a.nextStatuses || []).length && !a.canResolveReturn && !a.canRetryRefund && !a.canMarkRefundPaid && <small>No action needed</small>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {reviewing && <ReturnReview order={reviewing} onClose={() => setReviewing(null)} onDone={() => { setReviewing(null); reload(); }} />}
    </>
  );
};

export default AdminOrders;
