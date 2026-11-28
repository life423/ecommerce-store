import { shopSpaces } from '../lib/shopSpaces'
import { CatalogImage } from './CatalogImage'
import { Icon } from './Icon'
import { Reveal } from './Reveal'

export function ShopBySpace() {
  return (
    <section id="shop-by-space" className="shop-spaces page-width" aria-labelledby="shop-spaces-title">
      <Reveal>
        <div className="section-heading shop-spaces-heading">
          <div>
            <span className="eyebrow">FIND YOUR GROWING SPOT</span>
            <h2 id="shop-spaces-title">Shop by space</h2>
          </div>
          <p>Three ways to make room for green.</p>
        </div>
      </Reveal>
      <Reveal>
        <ul className="shop-spaces-grid">
          {shopSpaces.map(space => (
            <li key={space.id}>
              <a className="shop-space-card" href={`/?space=${space.id}#collection`}>
                <div className="shop-space-image">
                  <CatalogImage
                    src={space.image}
                    alt=""
                    aria-hidden="true"
                    width={960}
                    height={640}
                    loading="lazy"
                    decoding="async"
                    sizes="(max-width: 600px) calc(100vw - 40px), (max-width: 1340px) 31vw, 400px"
                  />
                </div>
                <div className="shop-space-caption">
                  <div>
                    <h3>{space.name}</h3>
                    <p>{space.description}</p>
                  </div>
                  <span className="shop-space-arrow" aria-hidden="true"><Icon name="arrow" size={19} /></span>
                </div>
              </a>
            </li>
          ))}
        </ul>
      </Reveal>
    </section>
  )
}
