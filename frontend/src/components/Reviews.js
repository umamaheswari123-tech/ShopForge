import React, { useCallback, useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/axiosConfig";
import { AuthContext } from "../context/AuthContext";
import { ToastContext } from "../context/ToastContext";
import { errMsg } from "../utils/format";

const Stars = ({ n }) => <span className="rating">{"★".repeat(n)}{"☆".repeat(5 - n)}</span>;

const Reviews = ({ productId, onChange }) => {
  const { userInfo } = useContext(AuthContext);
  const { showToast } = useContext(ToastContext);
  const [reviews, setReviews] = useState([]);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get(`/products/${productId}/reviews`).then((r) => setReviews(r.data)).catch(() => {});
  }, [productId]);

  useEffect(load, [load]);

  const mine = userInfo && reviews.find((r) => r.user === userInfo._id);
  useEffect(() => {
    if (mine) { setRating(mine.rating); setComment(mine.comment || ""); }
  }, [mine?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/products/${productId}/reviews`, { rating, comment });
      showToast(mine ? "Review updated" : "Thanks for your review!");
      load();
      onChange && onChange();
    } catch (err) {
      showToast(errMsg(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    if (!window.confirm("Delete this review?")) return;
    try {
      await api.delete(`/reviews/${id}`);
      setComment(""); setRating(5);
      load();
      onChange && onChange();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  return (
    <div className="reviews">
      <h3>Customer reviews ({reviews.length})</h3>
      {userInfo ? (
        <form onSubmit={submit} className="review-form">
          <label>Your rating
            <select value={rating} onChange={(e) => setRating(Number(e.target.value))}>
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} ★</option>)}
            </select>
          </label>
          <textarea placeholder="Share your experience (optional)" value={comment} maxLength={1000}
            onChange={(e) => setComment(e.target.value)} rows={3} />
          <button type="submit" disabled={busy}>{mine ? "Update review" : "Submit review"}</button>
        </form>
      ) : (
        <p className="muted"><Link to="/login" state={{ from: `/product/${productId}` }}>Login</Link> to write a review.</p>
      )}
      {reviews.length === 0 && <p className="muted">No reviews yet. Be the first!</p>}
      {reviews.map((r) => (
        <div key={r._id} className="review">
          <div className="review-head">
            <strong>{r.name}</strong> <Stars n={r.rating} />
            {r.verifiedPurchase && <span className="verified">✔ Verified purchase</span>}
            {userInfo && (userInfo._id === r.user || userInfo.role === "admin") && (
              <button className="link-btn" onClick={() => remove(r._id)}>Delete</button>
            )}
          </div>
          {r.comment && <p>{r.comment}</p>}
          <small className="muted">{new Date(r.createdAt).toLocaleDateString("en-IN")}</small>
        </div>
      ))}
    </div>
  );
};

export default Reviews;
