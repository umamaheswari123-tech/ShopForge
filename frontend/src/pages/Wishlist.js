import React, { useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/axiosConfig";
import { WishlistContext } from "../context/WishlistContext";
import ProductCard from "../components/ProductCard";
import Spinner from "../components/Spinner";
import ErrorState from "../components/ErrorState";
import useTitle from "../utils/useTitle";

const Wishlist = () => {
  useTitle("My Wishlist");
  const { ids } = useContext(WishlistContext);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    api.get("/wishlist").then((r) => setItems(r.data)).catch(() => setError("Could not load wishlist"))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Spinner />;
  if (error) return <ErrorState message={error} onRetry={() => window.location.reload()} />;
  const visible = items.filter((p) => ids.has(p._id)); // unhearted items disappear immediately

  return (
    <div>
      <h2>My Wishlist</h2>
      {visible.length === 0 ? (
        <div className="state-box"><p>Nothing saved yet.</p><Link to="/">Browse products</Link></div>
      ) : (
        <div className="product-grid">{visible.map((p) => <ProductCard key={p._id} product={p} />)}</div>
      )}
    </div>
  );
};

export default Wishlist;
