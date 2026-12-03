import React, { useCallback, useContext, useEffect, useState } from "react";
import useTitle from "../utils/useTitle";
import api from "../api/axiosConfig";
import { ToastContext } from "../context/ToastContext";
import Spinner from "../components/Spinner";
import SafeImage from "../components/SafeImage";
import AdminOrders from "../components/AdminOrders";
import { errMsg, money } from "../utils/format";

const emptyForm = { name: "", description: "", price: "", category: "", brand: "", stock: "", discountPercentage: "", imageUrl: "", featured: false };
const emptyCoupon = { code: "", type: "percent", value: "", minOrder: "", maxDiscount: "", usageLimit: "", expiresAt: "" };

const AdminDashboard = () => {
  useTitle("Admin");
  const [tab, setTab] = useState("products");
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [stats, setStats] = useState(null);
  const [coupons, setCoupons] = useState([]);
  const [couponForm, setCouponForm] = useState(emptyCoupon);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const { showToast } = useContext(ToastContext);

  const loadProducts = useCallback(async () => {
    try {
      const { data } = await api.get("/products", { params: { limit: 100, sort: "newest" } });
      setProducts(data.products);
      const cats = await api.get("/products/categories");
      setCategories(cats.data.map((c) => c.name));
    } catch (err) {
      showToast(errMsg(err, "Could not load products"), "error");
    }
  }, [showToast]);

  const loadOrders = useCallback(async () => {
    try {
      const { data } = await api.get("/orders");
      setOrders(data);
    } catch (err) {
      showToast(errMsg(err, "Could not load orders"), "error");
    }
  }, [showToast]);

  const loadCoupons = useCallback(async () => {
    try {
      const { data } = await api.get("/coupons");
      setCoupons(data);
    } catch (err) {
      showToast(errMsg(err, "Could not load coupons"), "error");
    }
  }, [showToast]);

  const loadStats = useCallback(() => api.get("/orders/stats").then((r) => setStats(r.data)).catch(() => {}), []);

  useEffect(() => {
    Promise.all([loadProducts(), loadOrders(), loadStats(), loadCoupons()]).finally(() => setLoading(false));
  }, [loadProducts, loadOrders, loadStats, loadCoupons]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    const payload = {
      ...form,
      price: Number(form.price),
      stock: Number(form.stock),
      discountPercentage: Number(form.discountPercentage || 0),
    };
    if (form.imageUrl) payload.images = [form.imageUrl];
    try {
      if (editingId) {
        await api.put(`/products/${editingId}`, payload);
        showToast("Product updated");
      } else {
        await api.post("/products", payload);
        showToast("Product added");
      }
      setForm(emptyForm);
      setEditingId(null);
      loadProducts();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  const handleEdit = (p) => {
    setForm({
      name: p.name, description: p.description, price: p.price, category: p.category, brand: p.brand || "",
      stock: p.stock, discountPercentage: p.discountPercentage || "", imageUrl: p.imageUrl || "", featured: !!p.featured,
    });
    setEditingId(p._id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleDelete = async (id, name) => {
    if (!window.confirm(`Delete "${name}"? This cannot be undone.`)) return;
    try {
      await api.delete(`/products/${id}`);
      showToast("Product deleted");
      loadProducts();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  const uploadImage = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return showToast("Image must be under 2 MB", "error");
    setUploading(true);
    try {
      const { data } = await api.post("/uploads", file, { headers: { "Content-Type": file.type || "application/octet-stream" } });
      setForm((f) => ({ ...f, imageUrl: data.url }));
      showToast("Image uploaded");
    } catch (err) {
      showToast(errMsg(err, "Upload failed"), "error");
    } finally {
      setUploading(false);
    }
  };

  const addCoupon = async (e) => {
    e.preventDefault();
    try {
      await api.post("/coupons", { ...couponForm, expiresAt: couponForm.expiresAt || null });
      showToast("Coupon created");
      setCouponForm(emptyCoupon);
      loadCoupons();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  const toggleCoupon = async (c) => {
    try {
      await api.put(`/coupons/${c._id}`, { ...c, active: !c.active });
      loadCoupons();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  const removeCoupon = async (c) => {
    if (!window.confirm(`Delete coupon ${c.code}?`)) return;
    try {
      await api.delete(`/coupons/${c._id}`);
      loadCoupons();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  const reloadOrders = useCallback(() => { loadOrders(); loadStats(); loadProducts(); }, [loadOrders, loadStats, loadProducts]);

  const toggleFeatured = async (p) => {
    try {
      const { data } = await api.put(`/products/${p._id}/featured`, { featured: !p.featured });
      setProducts((list) => list.map((x) => (x._id === p._id ? { ...x, featured: data.featured } : x)));
      showToast(data.featured ? `${p.name} is now featured` : `${p.name} removed from featured`);
      loadStats();
    } catch (err) {
      showToast(errMsg(err), "error");
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="admin-dashboard">
      <h2>Admin Dashboard</h2>
      {stats && (
        <div className="stat-grid">
          <div className="stat"><span>Revenue</span><strong>{money(stats.revenue)}</strong></div>
          <div className="stat"><span>Orders</span><strong>{stats.orders}</strong></div>
          <div className="stat"><span>Pending</span><strong>{stats.pending}</strong></div>
          <div className={stats.returnsPending ? "stat attention" : "stat"}><span>Returns to review</span><strong>{stats.returnsPending || 0}</strong></div>
          <div className="stat"><span>Refunded</span><strong>{money(stats.refundedTotal || 0)}</strong></div>
          <div className="stat"><span>Customers</span><strong>{stats.users}</strong></div>
          <div className="stat"><span>Featured products</span><strong>{stats.featured || 0}</strong></div>
          <div className="stat"><span>Low stock (≤5)</span><strong className={stats.lowStock ? "low" : ""}>{stats.lowStock}</strong></div>
        </div>
      )}
      <div className="tabs">
        <button className={tab === "products" ? "tab active" : "tab"} onClick={() => setTab("products")}>Products ({products.length})</button>
        <button className={tab === "orders" ? "tab active" : "tab"} onClick={() => setTab("orders")}>
          Orders ({orders.length}){stats && stats.returnsPending > 0 && <span className="tab-dot" title="Returns waiting for review" />}
        </button>
        <button className={tab === "coupons" ? "tab active" : "tab"} onClick={() => setTab("coupons")}>Coupons ({coupons.length})</button>
      </div>

      {tab === "products" && (
        <>
          <form onSubmit={handleSubmit} className="product-form">
            <input placeholder="Name" value={form.name} onChange={set("name")} required />
            <input placeholder="Brand" value={form.brand} onChange={set("brand")} />
            <input placeholder="Description" value={form.description} onChange={set("description")} required />
            <input placeholder="Category (e.g. electronics)" list="cat-list" value={form.category} onChange={set("category")} required />
            <datalist id="cat-list">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <input placeholder="Price (₹)" type="number" min="0" value={form.price} onChange={set("price")} required />
            <input placeholder="Discount % (optional)" type="number" min="0" max="90" value={form.discountPercentage} onChange={set("discountPercentage")} />
            <input placeholder="Stock" type="number" min="0" value={form.stock} onChange={set("stock")} required />
            <div className="upload-box">
              <SafeImage src={form.imageUrl} alt="" className="upload-preview" />
              <label className="upload-btn">
                {uploading ? "Uploading..." : "Upload image"}
                <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={uploadImage} disabled={uploading} hidden />
              </label>
            </div>
            <input placeholder="...or image path / URL" value={form.imageUrl} onChange={set("imageUrl")} />
            <label className="radio"><input type="checkbox" checked={form.featured} onChange={(e) => setForm({ ...form, featured: e.target.checked })} /> Show on the homepage as Featured</label>
            <div className="form-actions">
              <button type="submit">{editingId ? "Update Product" : "Add Product"}</button>
              {editingId && <button type="button" className="cancel-btn" onClick={() => { setForm(emptyForm); setEditingId(null); }}>Cancel</button>}
            </div>
          </form>
          <div className="table-wrap">
            <table className="admin-table">
              <thead><tr><th>Name</th><th>Category</th><th>Price</th><th>Stock</th><th>Featured</th><th>Actions</th></tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p._id}>
                    <td>{p.name}</td><td>{p.category}</td><td>{money(p.price)}</td>
                    <td className={p.stock <= 5 ? "low" : ""}>{p.stock}</td>
                    <td>
                      <button type="button" className={p.featured ? "star on" : "star"} onClick={() => toggleFeatured(p)}
                        aria-pressed={!!p.featured} title={p.featured ? "Remove from featured" : "Make featured"}>★</button>
                    </td>
                    <td>
                      <button onClick={() => handleEdit(p)}>Edit</button>{" "}
                      <button className="remove-btn" onClick={() => handleDelete(p._id, p.name)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "orders" && <AdminOrders orders={orders} reload={reloadOrders} />}

      {tab === "coupons" && (
        <>
          <form onSubmit={addCoupon} className="product-form">
            <input placeholder="Code (e.g. WELCOME10)" value={couponForm.code} onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })} required maxLength={30} />
            <select value={couponForm.type} onChange={(e) => setCouponForm({ ...couponForm, type: e.target.value })}>
              <option value="percent">Percent off (%)</option>
              <option value="flat">Flat off (₹)</option>
            </select>
            <input type="number" min="1" placeholder={couponForm.type === "percent" ? "Percent (1-90)" : "Amount (₹)"} value={couponForm.value} onChange={(e) => setCouponForm({ ...couponForm, value: e.target.value })} required />
            <input type="number" min="0" placeholder="Min. order ₹ (optional)" value={couponForm.minOrder} onChange={(e) => setCouponForm({ ...couponForm, minOrder: e.target.value })} />
            {couponForm.type === "percent" && (
              <input type="number" min="0" placeholder="Max discount ₹ (optional)" value={couponForm.maxDiscount} onChange={(e) => setCouponForm({ ...couponForm, maxDiscount: e.target.value })} />
            )}
            <input type="number" min="0" placeholder="Usage limit (optional)" value={couponForm.usageLimit} onChange={(e) => setCouponForm({ ...couponForm, usageLimit: e.target.value })} />
            <input type="date" title="Expiry date (optional)" value={couponForm.expiresAt} onChange={(e) => setCouponForm({ ...couponForm, expiresAt: e.target.value })} />
            <div className="form-actions"><button type="submit">Create coupon</button></div>
          </form>
          <div className="table-wrap">
            <table className="admin-table">
              <thead><tr><th>Code</th><th>Discount</th><th>Rules</th><th>Used</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {coupons.length === 0 && <tr><td colSpan="6">No coupons yet.</td></tr>}
                {coupons.map((c) => (
                  <tr key={c._id}>
                    <td><strong>{c.code}</strong></td>
                    <td>{c.type === "percent" ? `${c.value}%` : money(c.value)}</td>
                    <td><small>{[c.minOrder > 0 && `min ${money(c.minOrder)}`, c.maxDiscount > 0 && `max ${money(c.maxDiscount)}`, c.expiresAt && `until ${new Date(c.expiresAt).toLocaleDateString("en-IN")}`].filter(Boolean).join(" · ") || "-"}</small></td>
                    <td>{c.usedCount}{c.usageLimit > 0 ? ` / ${c.usageLimit}` : ""}</td>
                    <td>{c.active ? "Active" : "Off"}</td>
                    <td>
                      <button onClick={() => toggleCoupon(c)}>{c.active ? "Turn off" : "Turn on"}</button>{" "}
                      <button className="remove-btn" onClick={() => removeCoupon(c)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminDashboard;
