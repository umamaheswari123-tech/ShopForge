import React, { useContext, useState } from "react";
import api from "../api/axiosConfig";
import { ToastContext } from "../context/ToastContext";
import Modal from "./Modal";
import { errMsg, money } from "../utils/format";
import { RETURN_REASONS, formatDate, shortId } from "../utils/orders";

// Customer: "Return this order". The server re-checks everything (delivered, inside the window, one request only).
const ReturnModal = ({ order, onClose, onDone }) => {
  const { showToast } = useContext(ToastContext);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needsComment = reason === "other";

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!reason) return setError("Please choose a reason");
    if (needsComment && !comment.trim()) return setError("Please tell us what went wrong");
    setBusy(true);
    setError("");
    try {
      await api.post(`/orders/${order._id}/return`, { reason, comment: comment.trim() });
      showToast("Return requested. We will review it soon.");
      onDone();
    } catch (err) {
      setError(errMsg(err, "Could not request the return"));
      setBusy(false);
    }
  };

  const deadline = order.actions && order.actions.returnDeadline;
  return (
    <Modal title={`Return order #${shortId(order)}`} onClose={onClose}>
      <form onSubmit={submit} className="modal-form">
        <p className="muted">
          We will refund up to <strong>{money(order.actions ? order.actions.defaultReturnRefund : order.totalAmount)}</strong> (delivery charge is not refunded)
          once we approve the return.{deadline && <> You can request a return until {formatDate(deadline)}.</>}
        </p>
        <label>
          Why are you returning it?
          <select value={reason} onChange={(e) => setReason(e.target.value)} required>
            <option value="">Select a reason</option>
            {RETURN_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
        <label>
          {needsComment ? "Tell us more (required)" : "Anything else we should know? (optional)"}
          <textarea rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} required={needsComment} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy}>{busy ? "Sending..." : "Request return"}</button>
          <button type="button" className="outline-btn" onClick={onClose}>Close</button>
        </div>
      </form>
    </Modal>
  );
};

export default ReturnModal;
