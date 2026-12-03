import React, { useContext } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { CartContext } from "../context/CartContext";

const Navbar = () => {
  const { userInfo, logout } = useContext(AuthContext);
  const { count } = useContext(CartContext);
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  return (
    <nav className="navbar">
      <Link to="/" className="logo" aria-label="ShopForge home"><span className="logo-mark" aria-hidden="true">S</span>ShopForge</Link>
      <div className="nav-links">
        <NavLink to="/" end>Home</NavLink>
        <NavLink to="/cart">Cart ({count})</NavLink>
        {userInfo ? (
          <>
            <NavLink to="/wishlist">Wishlist</NavLink>
            <NavLink to="/orders">My Orders</NavLink>
            {userInfo.role === "admin" && <NavLink to="/admin">Admin</NavLink>}
            <NavLink to="/profile" className="hello">Hi, {userInfo.name.split(" ")[0]}</NavLink>
            <button onClick={handleLogout}>Logout</button>
          </>
        ) : (
          <>
            <NavLink to="/login">Login</NavLink>
            <NavLink to="/register">Register</NavLink>
          </>
        )}
      </div>
    </nav>
  );
};

export default Navbar;
