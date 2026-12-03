"""
ML microservice for the e-commerce platform.
Provides content-based product recommendations using TF-IDF + cosine similarity
on product name/description/category text — same technique used in the
Fake Job Posting Detection project, reused here for a different task.
"""

import os

from flask import Flask, request, jsonify
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
import pandas as pd

app = Flask(__name__)


def build_recommendations(target_id, products, top_n=4):
    """
    products: list of dicts with keys id, name, description, category
    Returns top_n most similar products to target_id (excluding itself).
    """
    if len(products) < 2:
        return []

    df = pd.DataFrame(products)
    # Combine text fields into a single "content" column for vectorizing
    for col in ("name", "description", "category"):
        df[col] = df[col].fillna("").astype(str)
    df["content"] = df["name"] + " " + df["description"] + " " + df["category"]

    vectorizer = TfidfVectorizer(stop_words="english")
    tfidf_matrix = vectorizer.fit_transform(df["content"])

    if target_id not in df["id"].values:
        return []

    target_idx = df.index[df["id"] == target_id][0]
    similarity_scores = cosine_similarity(tfidf_matrix[target_idx], tfidf_matrix).flatten()

    # Rank by similarity, excluding the product itself
    df["similarity"] = similarity_scores
    ranked = df[df["id"] != target_id].sort_values("similarity", ascending=False)

    top = ranked.head(top_n)
    return [{"id": row["id"], "name": row["name"], "score": round(row["similarity"], 3)}
            for _, row in top.iterrows()]


@app.route("/recommend", methods=["POST"])
def recommend():
    data = request.get_json(silent=True) or {}
    target_id = data.get("target_id")
    products = data.get("products", [])
    if not target_id or not isinstance(products, list):
        return jsonify({"recommendations": []}), 400
    try:
        return jsonify({"recommendations": build_recommendations(target_id, products)})
    except Exception as exc:  # never crash the service on bad input
        app.logger.error("recommend failed: %s", exc)
        return jsonify({"recommendations": []})


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"})


if __name__ == "__main__":
    port = int(os.environ.get('PORT', 5001))
    app.run(host='0.0.0.0', port=port, debug=False)
