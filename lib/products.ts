import { authorizedCatalogProducts } from "@/lib/authorized-catalog-products";
import { productCategories } from "@/lib/product-categories";
export { productCategories };

export const migrationPublishingEnabled = true;

export const products = authorizedCatalogProducts;
export function getCategory(slug: string) { return productCategories.find((category) => category.slug === slug); }
export function getProduct(category: string, slug: string) { return products.find((product) => product.category === category && product.slug === slug); }
