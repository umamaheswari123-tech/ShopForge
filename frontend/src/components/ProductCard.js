import React, { useContext } from "react";
import { Link } from "react-router-dom";
import { CartContext } from "../context/CartContext";
import { ToastContext } from "../context/ToastContext";
import SafeImage from "./SafeImage";
import WishlistButton from "./WishlistButton";
import { finalPrice, money } from "../utils/format";

const ProductCard = ({ product }) => {
  const { addToCart } = useContext(CartContext);
  const { showToast } = useContext(ToastContext);
  const outOfStock = product.stock === 0;
  const price = finalPrice(product);
  const hasDiscount = product.discountPercentage > 0;

  const handleQuickAdd = () => {
    const r = addToCart(product);
    showToast(r.ok ? `${product.name} added to cart` : r.message, r.ok ? "success" : "error");
  };

  return (
    <div className="product-card">
      <Link to={`/product/${product._id}`} className="card-link">
        <div className="img-wrap">
          <SafeImage src={product.imageUrl} alt={product.name} />
          {hasDiscount && <span className="badge">-{Math.round(product.discountPercentage)}%</span>}
          {product.featured && <span className="badge top-pick">Top pick</span>}
        </div>
        <h3>{product.name}</h3>
      </Link>
      <WishlistButton productId={product._id} />
      <p className="category">
        {product.category}
        {product.rating > 0 && <span className="rating"> ★ {product.rating}{product.numReviews > 0 && ` (${product.numReviews})`}</span>}
      </p>
      <p className="price">
        {money(price)} {hasDiscount && <s className="old-price">{money(product.price)}</s>}
      </p>
      {outOfStock ? (
        <button className="out-of-stock" disabled>Out of Stock</button>
      ) : (
        <button onClick={handleQuickAdd}>Add to Cart</button>
      )}
    </div>
  );
};

export default ProductCard;
