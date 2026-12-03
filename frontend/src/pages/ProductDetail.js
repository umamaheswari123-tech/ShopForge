import React, { useContext, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../api/axiosConfig";
import { CartContext } from "../context/CartContext";
import { ToastContext } from "../context/ToastContext";
import ProductCard from "../components/ProductCard";
import SafeImage from "../components/SafeImage";
import Reviews from "../components/Reviews";
import WishlistButton from "../components/WishlistButton";
import useTitle from "../utils/useTitle";
import Spinner from "../components/Spinner";
import ErrorState from "../components/ErrorState";
import { finalPrice, money } from "../utils/format";

const ProductDetail = () => {
  const { id } = useParams();
  const [product, setProduct] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [activeImg, setActiveImg] = useState("");
  const [qty, setQty] = useState(1);
  const [status, setStatus] = useState("loading"); // loading | ok | notfound | error
  useTitle(product ? product.name : "");
  const { addToCart } = useContext(CartContext);
  const { showToast } = useContext(ToastContext);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setProduct(null);
    setQty(1);
    window.scrollTo(0, 0);
    api
      .get(`/products/${id}`)
      .then(({ data }) => {
        if (cancelled) return;
        setProduct(data);
        setActiveImg(data.images?.[0] || data.imageUrl);
        setStatus("ok");
      })
      .catch((err) => !cancelled && setStatus(err.response?.status === 404 ? "notfound" : "error"));
    // recommendations are a bonus - never block the page on them
    api.get(`/products/${id}/recommendations`).then((r) => !cancelled && setRecommendations(r.data)).catch(() => {});
    return () => { cancelled = true; };
  }, [id]);

  if (status === "loading") return <Spinner />;
  if (status === "notfound")
    return (
      <div className="state-box">
        <h2>Product not found</h2>
        <Link to="/">Back to shop</Link>
      </div>
    );
  if (status === "error") return <ErrorState message="Could not load this product." onRetry={() => window.location.reload()} />;

  const gallery = product.images?.length ? product.images : [product.imageUrl];
  const price = finalPrice(product);
  const maxQty = Math.min(product.stock, 99);

  const handleAdd = () => {
    const r = addToCart(product, qty);
    showToast(r.ok ? `${product.name} added to cart` : r.message, r.ok ? "success" : "error");
  };

  return (
    <div className="product-detail">
      <div className="gallery">
        <SafeImage src={activeImg} alt={product.name} className="main-img" />
        {gallery.length > 1 && (
          <div className="thumbs">
            {gallery.map((g) => (
              <button key={g} className={g === activeImg ? "thumb active" : "thumb"} onClick={() => setActiveImg(g)}
                aria-label="Show image">
                <SafeImage src={g} alt="" />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="details">
        <h2>{product.name}</h2>
        <p className="category">
          {product.category}{product.brand && ` · ${product.brand}`}
          {product.rating > 0 && <span className="rating"> ★ {product.rating}</span>}
        </p>
        <p>{product.description}</p>
        <p className="price big">
          {money(price)}{" "}
          {product.discountPercentage > 0 && (
            <>
              <s className="old-price">{money(product.price)}</s>
              <span className="badge inline">-{Math.round(product.discountPercentage)}%</span>
            </>
          )}
        </p>
        <p className={product.stock > 0 ? "in-stock" : "no-stock"}>
          {product.stock === 0 ? "Out of stock" : product.stock <= 5 ? `Only ${product.stock} left` : "In stock"}
        </p>
        {product.stock > 0 && (
          <div className="qty-controls">
            <button onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease">−</button>
            <span>{qty}</span>
            <button onClick={() => setQty((q) => Math.min(maxQty, q + 1))} aria-label="Increase">+</button>
          </div>
        )}
        <div className="detail-actions">
          <button onClick={handleAdd} disabled={product.stock === 0}>
            {product.stock === 0 ? "Out of Stock" : "Add to Cart"}
          </button>
          <WishlistButton productId={product._id} />
        </div>
      </div>

      <div className="reviews-wrap">
        <Reviews productId={product._id}
          onChange={() => api.get(`/products/${id}`).then((r) => setProduct(r.data)).catch(() => {})} />
      </div>

      {recommendations.length > 0 && (
        <div className="recommendations">
          <h3>You may also like</h3>
          <div className="product-grid">
            {recommendations.map((r) => <ProductCard key={r._id} product={r} />)}
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductDetail;
