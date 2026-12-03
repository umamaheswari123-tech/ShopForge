import React, { useContext } from "react";
import { useNavigate } from "react-router-dom";
import { WishlistContext } from "../context/WishlistContext";
import { AuthContext } from "../context/AuthContext";
import { ToastContext } from "../context/ToastContext";

const WishlistButton = ({ productId }) => {
  const { ids, toggle } = useContext(WishlistContext);
  const { userInfo } = useContext(AuthContext);
  const { showToast } = useContext(ToastContext);
  const navigate = useNavigate();
  const active = ids.has(productId);

  const onClick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!userInfo) {
      showToast("Please login to save items", "error");
      return navigate("/login");
    }
    const ok = await toggle(productId);
    showToast(ok ? (active ? "Removed from wishlist" : "Saved to wishlist") : "Could not update wishlist", ok ? "success" : "error");
  };

  return (
    <button className={active ? "wish active" : "wish"} onClick={onClick}
      aria-label={active ? "Remove from wishlist" : "Add to wishlist"} aria-pressed={active}>
      {active ? "♥" : "♡"}
    </button>
  );
};

export default WishlistButton;
