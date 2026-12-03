import React, { useEffect, useState, useCallback } from "react";
import useTitle from "../utils/useTitle";
import api from "../api/axiosConfig";
import ProductCard from "../components/ProductCard";
import Spinner from "../components/Spinner";
import ErrorState from "../components/ErrorState";
import useConfig from "../utils/useConfig";
import { errMsg, money } from "../utils/format";

const Hero = ({ onShop }) => {
  const cfg = useConfig();
  const days = cfg.returnWindowDays;
  return (
  <section className="hero">
    <div>
      <p className="hero-kicker">New season, new finds</p>
      <h1>Everything worth owning, <span>in one place.</span></h1>
      <p className="hero-sub">Real products, honest prices, free delivery on orders of {money(cfg.freeShippingAbove)} or more{days > 0 && ` and easy ${days}-day returns`}.</p>
      <button type="button" className="hero-btn" onClick={onShop}>Start shopping</button>
    </div>
    <ul className="hero-points">
      <li><strong>Free delivery</strong><span>on orders of {money(cfg.freeShippingAbove)}+</span></li>
      {days > 0 && <li><strong>Easy returns</strong><span>within {days} days of delivery</span></li>}
      <li><strong>Safe payments</strong><span>UPI, cards or cash on delivery</span></li>
    </ul>
  </section>
  );
};

const Home = () => {
  useTitle("Shop");
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [featured, setFeatured] = useState([]);

  useEffect(() => {
    api.get("/products/featured", { params: { limit: 8 } }).then((r) => setFeatured(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    api.get("/products/categories").then((r) => setCategories(r.data)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 12, sort };
      if (debouncedSearch) params.search = debouncedSearch;
      if (category) params.category = category;
      const { data } = await api.get("/products", { params });
      setProducts(data.products);
      setPages(data.pages);
      setTotal(data.total);
    } catch (err) {
      setError(errMsg(err, "Could not load products"));
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, category, sort, page]);

  useEffect(() => {
    load();
  }, [load]);

  const goPage = (p) => {
    setPage(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const browsing = !debouncedSearch && !category && page === 1; // hero + featured only on the plain homepage
  const scrollToShop = () => document.getElementById("all-products")?.scrollIntoView({ behavior: "smooth" });

  return (
    <div className="home-page">
      {browsing && <Hero onShop={scrollToShop} />}
      {browsing && featured.length > 0 && (
        <section className="featured" aria-label="Featured products">
          <div className="section-head"><h2>Featured for you</h2><span className="muted">Hand-picked top rated products</span></div>
          <div className="product-grid">
            {featured.map((p) => <ProductCard key={p._id} product={p} />)}
          </div>
        </section>
      )}
      <div className="section-head" id="all-products"><h2>{browsing ? "All products" : "Results"}</h2></div>
      <div className="filters">
        <input type="search" placeholder="Search products or brands..." value={search}
          onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />
        <select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} aria-label="Category">
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name.charAt(0).toUpperCase() + c.name.slice(1)} ({c.count})
            </option>
          ))}
        </select>
        <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} aria-label="Sort">
          <option value="newest">Newest</option>
          <option value="price-asc">Price: Low to High</option>
          <option value="price-desc">Price: High to Low</option>
          <option value="rating">Top Rated</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>

      {loading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : products.length === 0 ? (
        <div className="state-box"><p>No products found.</p></div>
      ) : (
        <>
          <p className="result-count">{total} products</p>
          <div className="product-grid">
            {products.map((p) => <ProductCard key={p._id} product={p} />)}
          </div>
          {pages > 1 && (
            <div className="pagination">
              <button disabled={page <= 1} onClick={() => goPage(page - 1)}>← Prev</button>
              <span>Page {page} of {pages}</span>
              <button disabled={page >= pages} onClick={() => goPage(page + 1)}>Next →</button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default Home;
